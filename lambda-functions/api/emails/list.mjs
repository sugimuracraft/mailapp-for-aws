// function name: ExampleMailService-ListEmails

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { QueryCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const dynamodbClient = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(dynamodbClient);

const mailDomainName = process.env["MAIL_DOMAIN_NAME"]
const mailDomainNameSuffix = `@${mailDomainName}`;
const tableName = process.env["DYNAMODB_TABLE_NAME"];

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

// APIGW イベントからユーザーのメールアドレスを取り出す。
// AWS_PROXY + Cognito User Pool authorizer では JWT クレームが
// requestContext.authorizer 配下に入る（.claims ネスト / フラットいずれの形にも対応）。
// event.context は旧デプロイ（マッピングテンプレート）時代の形式。後方互換として残す。
const extractEmail = (event) => {
    const authorizer = event.requestContext?.authorizer ?? {};
    return event.context?.email ?? authorizer.claims?.email ?? authorizer.email;
};

export const handler = async (event) => {
    const userEmail = extractEmail(event);
    if (!userEmail || !userEmail.endsWith(mailDomainNameSuffix)) {
        throw new Error(`Unknown domain\'s mail. (email: ${userEmail})`);
    }
    const user = userEmail.replace(mailDomainNameSuffix, '');
    const params = {
        TableName: tableName,
        KeyConditionExpression: '#user = :user',
        ExpressionAttributeNames: {
            '#user': 'user',
        },
        ExpressionAttributeValues: {
            ':user': user,
        },
        Limit: 50,
        ScanIndexForward: false,  // 降順で取得（新しいものから）
        ConsistentRead: false,
    };
    // AWS_PROXY ではクエリ文字列は event.queryStringParameters に入る。
    const querystring = event.queryStringParameters ?? {};
    if ('k' in querystring) {
        params['ExclusiveStartKey'] = {
            user: user,
            receivedAt: querystring.k,
        };
    }
    const data = await docClient.send(new QueryCommand(params));
    return envelope(200, data);
};
