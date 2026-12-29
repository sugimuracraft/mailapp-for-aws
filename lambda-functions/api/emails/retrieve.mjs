// function name: ExampleMailService-RetrieveEmail

import {
    CopyObjectCommand,
    DeleteObjectCommand,
    GetObjectCommand,
    S3Client,
} from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { QueryCommand, UpdateCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const s3Client = new S3Client({region: process.env['S3_REGION']});
const dynamodbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamodbClient);

const mailDomainName = process.env['MAIL_DOMAIN_NAME'];
const mailDomainNameSuffix = `@${mailDomainName}`;

const bucketName = process.env['S3_BUCKET_NAME'];
const USERS_PREFIX = 'users/';
const NEW_DIR = 'new';
const READ_DIR = 'read';
const tableName = process.env['DYNAMODB_TABLE_NAME'];

// CORS: 実レスポンスへの Access-Control-Allow-Origin 付与に使う（未設定時はヘッダなし）。
const corsAllowOrigin = process.env['CORS_ALLOW_ORIGIN'];
const corsHeaders = corsAllowOrigin ? { 'Access-Control-Allow-Origin': corsAllowOrigin } : {};

// 旧デプロイ（マッピングテンプレート）では Lambda の戻り値 {statusCode, body} が
// HTTP レスポンスボディのまま返り、フロントは JSON.parse(response.body) で読んでいた。
// AWS_PROXY では statusCode/headers が直接 HTTP ステータス/ヘッダになるため、
// この契約を維持するためにボディへエンベロープを入れ直す（ADR-0011 Phase 2 修正メモ）。
const envelope = (statusCode, payload) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify({ statusCode, body: JSON.stringify(payload) }),
});

// APIGW イベントからユーザーのメールアドレスを取り出す（list.mjs と同じ）。
// AWS_PROXY + Cognito authorizer のクレームは requestContext.authorizer 配下。
// event.context は旧デプロイ（マッピングテンプレート）時代の形式（後方互換）。
const extractEmail = (event) => {
    const authorizer = event.requestContext?.authorizer ?? {};
    return event.context?.email ?? authorizer.claims?.email ?? authorizer.email;
};

const retrieveEmail = async (messageId) => {
    const response = await docClient.send(
        new QueryCommand({
            TableName: tableName,
            IndexName: 'messageId-index',
            KeyConditionExpression: '#messageId = :messageId',
            ExpressionAttributeNames: {
                '#messageId': 'messageId',
            },
            ExpressionAttributeValues: {
                ':messageId': messageId,
            },
            Limit: 1,
            ConsistentRead: false,
        })
    );
    return response.Items[0];
};

const readEmailBody = async (email) => {
    const response = await s3Client.send(
        new GetObjectCommand({
            Bucket: bucketName,
            Key: `${USERS_PREFIX}${email.user}/${email.status}/${email.messageId}`,
        })
    );
    const body = await response.Body.transformToString();
    return body;
};

const updateStatus = async (email) => {
    const response = await docClient.send(
        new UpdateCommand({
            TableName: tableName,
            Key: {
                user: email.user,
                receivedAt: email.receivedAt,
            },
            UpdateExpression: 'set #status = :status',
            ExpressionAttributeNames: {
                '#status': 'status',
            },
            ExpressionAttributeValues: {
                ':status': READ_DIR,
            },
            ReturnValues: 'ALL_NEW',
        })
    );
    return response.Attributes;
};

const moveToRead = async (email) => {
    await s3Client.send(
        new CopyObjectCommand({
            CopySource: `/${bucketName}/${USERS_PREFIX}${email.user}/${NEW_DIR}/${email.messageId}`,
            Bucket: bucketName,
            Key: `${USERS_PREFIX}${email.user}/${email.status}/${email.messageId}`,
        })
    );
    await s3Client.send(
        new DeleteObjectCommand({
            Bucket: bucketName,
            Key: `${USERS_PREFIX}${email.user}/${NEW_DIR}/${email.messageId}`,
        })
    );
};

export const handler = async (event) => {
    const userEmail = extractEmail(event);
    if (!userEmail || !userEmail.endsWith(mailDomainNameSuffix)) {
        throw new Error(`Unknown domain\'s mail. (email: ${userEmail})`);
    }
    const user = userEmail.replace(mailDomainNameSuffix, '');
    // AWS_PROXY ではパスパラメータは event.pathParameters に入る。
    let email = await retrieveEmail(event.pathParameters.messageId);
    if (!email) {
        throw new Error(`Email not found. (messageId: ${event.pathParameters.messageId})`);
    }
    if (email.user !== user) {
        console.info();
        throw new Error(`Unknown messageId. email.user (${email.user}) !== user (${user})`);
    }
    const body = await readEmailBody(email);
    if (email.status === NEW_DIR) {
        email = await updateStatus(email);
        await moveToRead(email);
    }
    email["body"] = body;
    return envelope(200, email);
};
