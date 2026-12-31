// function name: SaintSouthMailService-SettingsSlack
//
// Slack 通知連携の設定 API（単一 Lambda・event.httpMethod で内部ルーティング。ADR-0011 D-5）
//   GET    /settings/slack       連携状態の取得（マスク済みトークン / teamName / 送信先）
//   PUT    /settings/slack       作成 / 更新（auth.test 検証後に保存）
//   DELETE /settings/slack       連携解除（settings item を削除）
//   POST   /settings/slack/test  テスト通知の送信（送信先込みのエンドツーエンド確認）
//
// Slack API は Node.js ランタイム組み込み fetch で呼ぶ（追加依存なし）。
// タイムアウトは AbortController（~5 秒）。

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, GetCommand, PutCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const dynamodbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamodbClient);

const mailDomainName = process.env['MAIL_DOMAIN_NAME'];
const mailDomainNameSuffix = `@${mailDomainName}`;
const settingsTableName = process.env['DYNAMODB_SETTINGS_TABLE_NAME'];

const SLACK_API_BASE = 'https://slack.com/api';
const SLACK_TIMEOUT_MS = 5000;
const DESTINATION_TYPES = ['dm', 'channel'];

// CORS: 実レスポンスへの Access-Control-Allow-Origin 付与に使う（未設定時はヘッダなし）。
const corsAllowOrigin = process.env['CORS_ALLOW_ORIGIN'];
const corsHeaders = corsAllowOrigin ? { 'Access-Control-Allow-Origin': corsAllowOrigin } : {};

// 旧デプロイ（マッピングテンプレート）では Lambda の戻り値 {statusCode, body} が
// HTTP レスポンスボディのまま返り、フロントは JSON.parse(response.body) で読んでいた。
// AWS_PROXY では statusCode/headers が直接 HTTP ステータス/ヘッダになるため、
// この契約を維持するためにボディへエンベロープを入れ直す（ADR-0011 Phase 2 修正メモ）。
const response = (statusCode, body) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify({ statusCode, body: JSON.stringify(body) }),
});

// APIGW イベントからユーザーのメールアドレスを取り出す。
// AWS_PROXY + Cognito User Pool authorizer では JWT クレームが
// requestContext.authorizer 配下に入る（.claims ネスト / フラットいずれの形にも対応）。
// event.context は旧デプロイ（マッピングテンプレート）時代の形式（後方互換）。
const getUser = (event) => {
    const authorizer = event.requestContext?.authorizer ?? {};
    const email = event.context?.email ?? authorizer.claims?.email ?? authorizer.email;
    if (!email || !email.endsWith(mailDomainNameSuffix)) {
        throw new Error(`Unknown domain\'s mail. (email: ${email})`);
    }
    return email.replace(mailDomainNameSuffix, '');
};

/**
 * Slack API を呼ぶ（Web API メソッドは POST + JSON）。
 * AbortController でタイムアウト（既定 ~5 秒）する。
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

// API レスポンスに完全なトークンを返さない（ADR-0011 D-4: マスクのみ）。
const maskToken = (botToken) => `****${botToken.slice(-4)}`;

const toPublicSettings = (slack) => ({
    configured: true,
    botToken: maskToken(slack.botToken),
    teamName: slack.teamName,
    destinationType: slack.destinationType,
    destinationId: slack.destinationId,
    updatedAt: slack.updatedAt,
});

const getSlackSettings = async (user) => {
    const data = await docClient.send(
        new GetCommand({
            TableName: settingsTableName,
            Key: { user },
        })
    );
    return data.Item?.slack;
};

/**
 * Slack にメッセージを送る。dm の場合は conversations.open で DM 会話の ID を解決する
 * （同一 users での再呼び出しは既存会話を返るため DM が重複しない）。
 * 失敗時は Error（Slack のエラーコード）を投げる。呼び出し側で握りつぶすこと。
 */
const sendSlackMessage = async (slack, text, timeoutMs = SLACK_TIMEOUT_MS) => {
    let channel = slack.destinationId;
    if (slack.destinationType === 'dm') {
        const open = await slackApi('conversations.open', slack.botToken, { users: slack.destinationId }, timeoutMs);
        if (!open.ok) {
            throw new Error(open.error || 'conversations.open_failed');
        }
        channel = open.channel.id;
    }
    const post = await slackApi('chat.postMessage', slack.botToken, { channel, text }, timeoutMs);
    if (!post.ok) {
        throw new Error(post.error || 'chat.postMessage_failed');
    }
};

const handleGet = async (user) => {
    const slack = await getSlackSettings(user);
    if (!slack || !slack.enabled) {
        return response(200, { configured: false });
    }
    return response(200, toPublicSettings(slack));
};

const handlePut = async (user, event) => {
    const body = JSON.parse(event.body || '{}');
    const { botToken, destinationType, destinationId } = body;
    if (!botToken || !destinationType || !destinationId) {
        return response(400, { message: 'botToken / destinationType / destinationId are required.' });
    }
    if (!DESTINATION_TYPES.includes(destinationType)) {
        return response(400, { message: `destinationType must be one of: ${DESTINATION_TYPES.join(', ')}.` });
    }
    // Bot Token（xoxb-）のみ受け付ける（ADR-0011 D-2 / レビュー後修正 2026-12-31）。
    //   User Token（xoxp-）は auth.test がチーム情報を返すため検証を通過してしまい、
    //   通知が利用者本人の権限・スコープで投稿される（意図しない権限での投稿リスク）。
    //   App-level Token（xapp-）はチーム情報を持たないが、入口で明示的に拒否する。
    if (!botToken.startsWith('xoxb-')) {
        return response(400, { message: 'Only Slack Bot Token (xoxb-...) is supported. (check the token)' });
    }
    // トークン検証 + ワークスペース名の取得。invalid_auth 等なら保存しない（ADR-0011 D-3）。
    let auth;
    try {
        auth = await slackApi('auth.test', botToken, {});
    } catch (e) {
        console.error(`slack auth.test failed for ${user}: ${e.message}`);
        return response(400, { message: 'Failed to reach Slack API. (check network / token)' });
    }
    if (!auth.ok) {
        return response(400, { message: `Slack token validation failed. (${auth.error || 'unknown_error'})` });
    }
    // auth.test のレスポンスをログする（トークンは含まれない）。チーム情報の欠如調査用。
    console.info(`slack auth.test result for ${user}: ${JSON.stringify(auth)}`);
    // チーム情報が欠くと保存できない: Item に undefined 値があると DynamoDB DocumentClient の
    // マーシャリングが例外を投げる（→ APIGW 502 の原因だった）。明示的なエラーとして返す。
    if (!auth.team_id || !auth.team) {
        return response(400, { message: 'Slack auth.test did not return workspace info. (check the token)' });
    }
    const slack = {
        enabled: true,
        botToken,
        teamId: auth.team_id,
        teamName: auth.team,
        destinationType,
        destinationId,
        updatedAt: new Date().toISOString(),
    };
    // 保存対象をマスク済みトークン付きでログする（undefined フィールドの特定用）。
    console.info(`saving slack settings for ${user}: ${JSON.stringify({ ...slack, botToken: maskToken(botToken) })}`);
    try {
        await docClient.send(
            new PutCommand({
                TableName: settingsTableName,
                Item: { user, slack },
            })
        );
    } catch (e) {
        // DynamoDB 書き込みの失敗を未処理例外（502）にしない。
        // 詳細（テーブル名 / IAM ARN 等を含み得る）はサーバー側のログにのみ記録する。
        console.error(`failed to save slack settings for ${user}: ${e.message}`);
        // 応答には固定メッセージのみを返す（内部例外詳細の漏えい防止・レビュー後修正 2026-12-31）。
        return response(500, { message: 'Failed to save settings. (please retry later)' });
    }
    console.info(`slack settings saved for ${user} (team: ${auth.team}).`);
    return response(200, toPublicSettings(slack));
};

const handleDelete = async (user) => {
    await docClient.send(
        new DeleteCommand({
            TableName: settingsTableName,
            Key: { user },
        })
    );
    console.info(`slack settings deleted for ${user}.`);
    return response(200, { configured: false });
};

const handleTest = async (user) => {
    const slack = await getSlackSettings(user);
    if (!slack || !slack.enabled) {
        return response(400, { message: 'Slack integration is not configured.' });
    }
    try {
        await sendSlackMessage(
            slack,
            'メール受信サービスのテスト通知です。\nこのメッセージが届いていれば、Slack 連携は正常に動作しています。'
        );
    } catch (e) {
        // 詳細はサーバー側のログにのみ記録する。
        console.error(`slack test notification failed for ${user}: ${e.message}`);
        // 応答には Slack エラーコード（小文字 snake_case・例: channel_not_found / not_in_channel）のみ
        // 透過させ、その他の例外詳細（内部情報の漏えい防止）は含めない（レビュー後修正 2026-12-31）。
        const code = typeof e.message === 'string' && /^[a-z_]+$/.test(e.message) ? ` (${e.message})` : '';
        return response(400, { message: `Failed to send test notification.${code}` });
    }
    return response(200, { sent: true });
};

export const handler = async (event) => {
    const user = getUser(event);
    // API Gateway REST プロキシイベントのパスはトップレベルの `resource`（ステージ名を含まない
    // リソースパスパターン、例: /settings/slack/test）。`resourcePath` はトップレベルには存在せず
    // requestContext 配下にネストしているためフォールバックとして参照する。
    // 誤ったフィールド名（event.resourcePath）では全ルートが undefined になり 404 に落ちる
    // （合成イベント検証では検出できず、実イベントで判明: ADR-0011 Phase 5 修正）。
    const resourcePath = event.resource ?? event.requestContext?.resourcePath;
    const route = `${event.httpMethod} ${resourcePath}`;
    switch (route) {
        case 'GET /settings/slack':
            return await handleGet(user);
        case 'PUT /settings/slack':
            return await handlePut(user, event);
        case 'DELETE /settings/slack':
            return await handleDelete(user);
        case 'POST /settings/slack/test':
            return await handleTest(user);
        default:
            console.warn(`unknown route: ${route}`);
            return response(404, { message: 'Not found.' });
    }
};