// function name: <project_name>-SlackNotify
//
// 新規メールの Slack 通知（S3 トリガー。ADR-0011 D-3 改訂 / レビュー後修正 2026-12-31）
//
// トリガー: メールバケットの S3 イベント通知（users/ プレフィックス・ObjectCreated）。
//   handleReceiveSESMail が新規メールを users/<user>/new/<messageId> へコピーすると、
//   この関数がその配置を検知して Slack 通知を送る（設定済みかつ有効な場合のみ）。
//
// handleReceiveSESMail（SNS トリガー）から分離した理由:
//   従来は受信処理の途中で通知を送っていたため、Slack の応答が遅れると Lambda の
//   残り時間バジェットが枯渇し、残りの宛先への配送が中断する恐れがあった。
//   S3 トリガーの別関数に分離することで、Slack の遅延・失敗がメール処理経路に
//   影響しなくなる。この関数の失敗は通知の欠落・重複にとどまり（best effort）、
//   メール配信そのものには影響しない。

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';

const dynamodbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamodbClient);

const tableName = process.env['DYNAMODB_TABLE_NAME'];
const settingsTableName = process.env['DYNAMODB_SETTINGS_TABLE_NAME'];
const webAppUrl = process.env['WEB_APP_URL'];

const SLACK_API_BASE = 'https://slack.com/api';
const SLACK_TIMEOUT_MS = 5000;

// S3 イベントは CopyObject 直後に発火し、DynamoDB Put（および GSI への伝播）はその後
// に実行されるため競合する。メタデータが現れるまで短い間隔でリトライして待つ
// （best effort。見つからなければ断念）。
const MAIL_LOOKUP_MAX_ATTEMPTS = 4;
const MAIL_LOOKUP_RETRY_INTERVAL_MS = 1000;

// users/<user>/new/<messageId> 形式のキーのみ対象
// （retrieve の既読化で生じる read/ 以下のオブジェクト等はスキップする）。
const NEW_MAIL_KEY_PATTERN = /^users\/([^/]+)\/new\/(.+)$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Slack API を呼ぶ（AbortController でタイムアウト）。失敗時は例外を投げる。
 * 呼び出し側で必ず握りつぶすこと。
 */
const slackApi = async (method, botToken, payload, timeoutMs = SLACK_TIMEOUT_MS) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`${SLACK_API_BASE}/${method}`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${botToken}`,
                'Content-Type': 'application/json; charset=utf-8',
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
        });
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Slack 記法（mrkdwn）をエスケープする（ADR-0011 D-6 / レビュー後修正）。
 * 外部の送信者は件名を使ってチャンネル全体へのメンション（<!channel> / <!everyone>）や
 * 偽装リンク（<http://...|Google>）を挿入できるため、以下で無効化する:
 *   - 制御文字 / 改行の除去（メッセージ構造の破壊を防ぐ）
 *   - & < > → &amp; &lt; &gt;（Slack 公式エスケープ。リンク・特殊メンションの解釈を無効化）
 *   - @ の直後にゼロ幅スペース（U+200B）を挿入し、@channel / @here / @user が
 *     メンションとして解釈されるのを防ぐ（表示は変わらない）
 */
const escapeSlackText = (text) => {
    return String(text ?? '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/@/g, '@\u200B');
};

// 通知メッセージの整形（ADR-0011 D-6）。件名は長文化防止に先頭 ~100 文字へ切り詰める
// （エスケープ前に切り詰める: エスケープ後に切ると実体文字参照（&amp; 等）を途中で切ることになる）。
const buildNotificationText = (mail) => {
    const subject = escapeSlackText((mail.subject || '(no subject)').slice(0, 100));
    const from = escapeSlackText(mail.from || '');
    const receivedAt = new Date(mail.receivedAt).toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo'});
    return [
        '📬 新しいメールが届きました',
        `From: ${from}`,
        `Subject: ${subject}`,
        `受信: ${receivedAt}`,
        `詳細: ${webAppUrl}/emails/${mail.messageId}`,
    ].join('\n');
};

/**
 * Slack にメッセージを送る。dm の場合は conversations.open で DM 会話の ID を解決する
 * （同一 users での再呼び出しは既存会話を返すため DM が重複しない）。
 * 失敗時は Error（Slack のエラーコード）を投げる。呼び出し側で握りつぶすこと。
 */
const sendSlackMessage = async (slack, text, timeoutMs = SLACK_TIMEOUT_MS) => {
    let channel = slack.destinationId;
    if (slack.destinationType === 'dm') {
        const open = await slackApi('conversations.open', slack.botToken, {users: slack.destinationId}, timeoutMs);
        if (!open.ok) {
            throw new Error(open.error || 'conversations.open_failed');
        }
        channel = open.channel.id;
    }
    const post = await slackApi('chat.postMessage', slack.botToken, {channel, text}, timeoutMs);
    if (!post.ok) {
        throw new Error(post.error || 'chat.postMessage_failed');
    }
};

/**
 * mail テーブルから messageId に一致するメタデータを探す（GSI messageId-index 経由）。
 * S3 イベントは DynamoDB Put（および GSI 伝播）より先に届く可能性があるため、
 * 短い間隔でリトライする。
 *
 * 主キーテーブル（user + receivedAt 昇順）へのクエリを使わない理由:
 *   DynamoDB は Limit を FilterExpression より先に適用する。Limit: 5 では古いメールを
 *   5 件以上持つユーザーの場合、先頭ページ以降の新着メールが決して見つからず
 *   （LastEvaluatedKey を使わないリトライは同じ先頭ページを繰り返すだけ）。
 *   GSI なら messageId で直接引くため、ユーザーのメール数に依存しない。
 *
 * Message-ID は送信者が制御できるため、同一 messageId に別ユーザーの item が
 * 混在し得る。FilterExpression で user を照合し、1 ページで見つからなければ
 * LastEvaluatedKey でページングを尽くすまで継続する（messageId が一意な通常は
 * 1 ページで完了する）。
 * @returns {object|null} 見つかった item（見つからなければ null）
 */
const findMailItem = async (user, messageId) => {
    for (let attempt = 1; attempt <= MAIL_LOOKUP_MAX_ATTEMPTS; attempt++) {
        let exclusiveStartKey;
        do {
            const data = await docClient.send(
                new QueryCommand({
                    TableName: tableName,
                    IndexName: 'messageId-index',
                    KeyConditionExpression: '#messageId = :messageId',
                    FilterExpression: '#user = :user',
                    ExpressionAttributeNames: {
                        '#messageId': 'messageId',
                        '#user': 'user', // 'user' は DynamoDB の予約語のため # でエスケープ
                    },
                    ExpressionAttributeValues: {
                        ':messageId': messageId,
                        ':user': user,
                    },
                    ExclusiveStartKey: exclusiveStartKey,
                })
            );
            const items = data.Items ?? [];
            if (items.length > 0) {
                return items[0];
            }
            exclusiveStartKey = data.LastEvaluatedKey;
        } while (exclusiveStartKey);
        if (attempt < MAIL_LOOKUP_MAX_ATTEMPTS) {
            await sleep(MAIL_LOOKUP_RETRY_INTERVAL_MS);
        }
    }
    return null;
};

const processRecord = async (record) => {
    // S3 イベントのキーは URL エンコードされている（スペースは + になる）。デコードして照合する。
    const key = decodeURIComponent((record.s3?.object?.key ?? '').replace(/\+/g, ' '));
    const match = NEW_MAIL_KEY_PATTERN.exec(key);
    if (!match) {
        // 新規メールのオブジェクトではない（read/ 配下等）→ スキップ
        console.info(`skip non-new-mail object: ${key}`);
        return;
    }
    const [, user, messageId] = match;

    if (!settingsTableName || !webAppUrl) {
        console.info('DYNAMODB_SETTINGS_TABLE_NAME / WEB_APP_URL are not set. skip notification.');
        return;
    }

    const settings = await docClient.send(
        new GetCommand({
            TableName: settingsTableName,
            Key: {user},
        })
    );
    const slack = settings.Item?.slack;
    if (!slack || !slack.enabled) {
        return; // 未連携 / 無効 → スキップ
    }

    const mail = await findMailItem(user, messageId);
    if (!mail) {
        console.error(`mail metadata not found for ${user} / ${messageId} (DynamoDB Put may have failed).`);
        return;
    }

    try {
        await sendSlackMessage(slack, buildNotificationText(mail));
        console.info(`slack notification sent to ${user} (${messageId}).`);
    } catch (e) {
        // Slack 側の失敗（トークン失効・チャンネル削除・レート制限等）はログのみに留める。
        console.error(`slack notification failed for ${user} (${messageId}): ${e && e.message ? e.message : e}`);
    }
};

export const handler = async (event) => {
    for (const record of event.Records ?? []) {
        try {
            await processRecord(record);
        } catch (e) {
            // best effort: 例外を投げない。S3 通知の再試行は通知の重複を生むだけで、
            // メール配信（この時点ですでに完了している）には影響しないため再試行させない。
            console.error(`slack-notify record processing failed: ${e && e.message ? e.message : e}`);
        }
    }
};