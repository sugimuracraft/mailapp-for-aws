// function name: handleReceiveSESMail

import {
    CopyObjectCommand,
    DeleteObjectCommand,
    S3Client,
} from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

const s3Client = new S3Client({region: process.env['S3_REGION']});
const dynamodbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamodbClient);

const mailDomainName = process.env['MAIL_DOMAIN_NAME'];
const mailDomainNameSuffix = `@${mailDomainName}`;
const usernameDelimiter = process.env['USERNAME_DELIMITER'];
const TRUSH_PREFIX = 'trash/';
const USERS_PREFIX = 'users/';

const tableName = process.env['DYNAMODB_TABLE_NAME'];
// Slack 通知（ADR-0011 D-3 / D-6）。未設定時は通知をスキップする。
const settingsTableName = process.env['DYNAMODB_SETTINGS_TABLE_NAME'];
const webAppUrl = process.env['WEB_APP_URL'];

const SLACK_API_BASE = 'https://slack.com/api';
const SLACK_TIMEOUT_MS = 5000;

/**
 * Slack API を呼ぶ（AbortController でタイムアウト）。失敗時は例外を投げる。
 * 呼び出し側は notifySlack() で必ず握りつぶすこと。
 */
const slackApi = async (method, botToken, payload, timeoutMs) => {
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

// 通知メッセージの整形（ADR-0011 D-6）。件名は長文化防止に先頭 ~100 文字へ切り詰める。
const buildNotificationText = (mail) => {
    const subject = (mail.commonHeaders.subject || '(no subject)').slice(0, 100);
    const receivedAt = new Date(mail.timestamp).toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo'});
    return [
        '📬 新しいメールが届きました',
        `From: ${mail.commonHeaders.returnPath || ''}`,
        `Subject: ${subject}`,
        `受信: ${receivedAt}`,
        `詳細: ${webAppUrl}/emails/${mail.messageId}`,
    ].join('\n');
};

/**
 * 新規メール受信の Slack 通知を送る（best effort。ADR-0011 D-3）。
 * ⚠️ 例外を絶対に外に出さない: handleReceiveSESMail は SNS トリガーであり、
 * 例外を出すとバッチ全体が再試行されメール処理（S3 コピー / Put）が重複する。
 * Slack 側の失敗（トークン失効・チャンネル削除・レート制限等）は console.error のみ。
 * @param {number} timeoutMs Slack 呼び出しの残り時間バジェット（0 以下ならスキップ）
 */
const notifySlack = async (user, mail, timeoutMs) => {
    if (!settingsTableName || !webAppUrl) {
        return;
    }
    if (timeoutMs <= 0) {
        // Lambda の残り時間が不足。タイムアウト → SNS 再試行 → メール処理重複になるため送信しない。
        console.info(`slack notification skipped for ${user} (not enough remaining time).`);
        return;
    }
    try {
        const data = await docClient.send(
            new GetCommand({
                TableName: settingsTableName,
                Key: {user},
            })
        );
        const slack = data.Item?.slack;
        if (!slack || !slack.enabled) {
            return; // 未連携 / 無効 → スキップ
        }
        let channel = slack.destinationId;
        if (slack.destinationType === 'dm') {
            const open = await slackApi('conversations.open', slack.botToken, {users: slack.destinationId}, timeoutMs);
            if (!open.ok) {
                throw new Error(open.error || 'conversations.open_failed');
            }
            channel = open.channel.id;
        }
        const post = await slackApi('chat.postMessage', slack.botToken, {channel, text: buildNotificationText(mail)}, timeoutMs);
        if (!post.ok) {
            throw new Error(post.error || 'chat.postMessage_failed');
        }
        console.info(`slack notification sent to ${user}.`);
    } catch (e) {
        console.error(`slack notification failed for ${user}: ${e && e.message ? e.message : e}`);
    }
};

// Lambda の残り時間から Slack 呼び出しのバジェットを算出する（末尾 1 秒は予約）。
const slackTimeoutBudget = (context) => {
    return Math.min(SLACK_TIMEOUT_MS, context.getRemainingTimeInMillis() - 1000);
};

const processMessageAsync = async (record, context) => {
    // see: https://docs.aws.amazon.com/ja_jp/ses/latest/dg/receiving-email-notifications-contents.html

    const message = JSON.parse(record.Sns.Message);

    // check notificationType (this may always be "Received")
    if (message.notificationType !== "Received") {
        console.info(`notificationType ${message.notificationType} is not "Received".`);
        await moveToTrash(message);
        return await Promise.resolve(record);
    }

    // destinations check.
    const destinations = filterDestinations(message.mail.destination);
    if (destinations.length <= 0) {
        console.info(`destinations are not include own domain ${mailDomainName}".`);
        await moveToTrash(message);
        return await Promise.resolve(record);
    }

    // check spam.
    const spam = filterSpam(message);
    if (spam !== null) {
        const key = message.receipt.action.objectKey.replace(
            message.receipt.action.objectKeyPrefix, ''
        );
        console.info(`message ${key} has some spam.`);
        await moveToTrash(message);
        return await Promise.resolve(record);
    }

    // delivery message to destinations.
    await moveToUsers(message, destinations, context);
    return await Promise.resolve(record);
};

const filterDestinations = (destinations) => {
    return destinations.filter((v) => {
        return v.endsWith(mailDomainNameSuffix);
    });
};

/**
 * Filter the spam message.
 * @param {*} message 
 * @returns null: OK, message: Spam message.
 */
const filterSpam = (message) => {
    if (message.receipt.spamVerdict.status !== 'PASS') {
        console.info(`spamVerdict is not PASS, from ${message.mail.commonHeaders.returnPath}`);
        return message;
    }
    if (message.receipt.virusVerdict.status !== 'PASS') {
        console.info(`virusVerdict is not PASS, from ${message.mail.commonHeaders.returnPath}`);
        return message;
    }
    if (message.receipt.spfVerdict.status !== 'PASS') {
        // return message;
        console.info(`spfVerdict is not PASS, from ${message.mail.commonHeaders.returnPath}`);
        return null;
    }
    if (message.receipt.dkimVerdict.status !== 'PASS') {
        // return message;
        console.info(`dkimVerdict is not PASS, from ${message.mail.commonHeaders.returnPath}`);
        return null;
    }
    if (message.receipt.dmarcVerdict.status !== 'PASS') {
        // return message;
        console.info(`dmarcVerdict is not PASS, from ${message.mail.commonHeaders.returnPath}`);
        return null;
    }
    return null;
};

const moveToTrash = async (message) => {
    await s3Client.send(
        new CopyObjectCommand({
            CopySource: `/${message.receipt.action.bucketName}/${message.receipt.action.objectKey}`,
            Bucket: message.receipt.action.bucketName,
            Key: `${TRUSH_PREFIX}${message.mail.messageId}`,
        })
    );
    await s3Client.send(
        new DeleteObjectCommand({
            Bucket: message.receipt.action.bucketName,
            Key: message.receipt.action.objectKey,
        })
    );
};

const moveToUsers = async (message, destinations, context) => {
    for (const destination of destinations) {
        let user = destination.replace(mailDomainNameSuffix, ''); // remove domain part.
        user = user.split(usernameDelimiter)[0]; // remove alias.
        const defaultDir = 'new';
        await s3Client.send(
            new CopyObjectCommand({
                CopySource: `/${message.receipt.action.bucketName}/${message.receipt.action.objectKey}`,
                Bucket: message.receipt.action.bucketName,
                Key: `${USERS_PREFIX}${user}/${defaultDir}/${message.mail.messageId}`,
            })
        );
        await docClient.send(
            new PutCommand({
                TableName: tableName,
                Item: {
                    'user': user,
                    'receivedAt': message.mail.timestamp,
                    'status': defaultDir,
                    'messageId': message.mail.messageId,
                    'from': message.mail.commonHeaders.returnPath || '',
                    'subject': message.mail.commonHeaders.subject || '',
                },
            })
        );
        console.info(`delivered to ${destination}.`);
        // 新規メール確定（Put 成功後）の Slack 通知。best effort で例外を投げない（ADR-0011 D-3）。
        await notifySlack(user, message.mail, slackTimeoutBudget(context));
    }
    console.log(JSON.stringify({
        message: 'delete object from "borrowing"',
        Bucket: message.receipt.action.bucketName,
        Key: message.receipt.action.objectKey,
    }));
    await s3Client.send(
        new DeleteObjectCommand({
            Bucket: message.receipt.action.bucketName,
            Key: message.receipt.action.objectKey,
        })
    );
};

export const handler = async (event, context) => {
    const promises = event.Records.map(record => processMessageAsync(record, context));
    await Promise.all(promises);

    const response = {
        statusCode: 200,
        body: JSON.stringify('done'),
    };
    return response;
};
