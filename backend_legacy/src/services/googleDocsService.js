const { Readable } = require('stream');
const { createOAuthClient } = require('./googleOAuthService');

async function downloadAndSaveToDrive(pdfBuffer, filename, userTokens) {
    const auth = createOAuthClient();
    const { google } = require('googleapis');
    auth.setCredentials({
        access_token: userTokens.accessToken,
        expiry_date: userTokens.expiryDate,
    });
    const drive = google.drive({ version: 'v3', auth });
    const folderId = process.env.GOOGLE_DOCS_FOLDER_ID;
    await drive.files.create({
        requestBody: {
            name: filename,
            mimeType: 'application/pdf',
            ...(folderId ? { parents: [folderId] } : {}),
        },
        media: {
            mimeType: 'application/pdf',
            body: Readable.from(pdfBuffer),
        },
        fields: 'id',
        supportsAllDrives: true,
    }, { timeout: 30000 });
}

module.exports = { downloadAndSaveToDrive };
