
/************************************************************
 * TBARC FEE RECEIPT MANAGEMENT SYSTEM
 * Receipt format: TBARC-FR-001
 * Token-protected private receipt verification integration
 ************************************************************/

const CONFIG = {
  SPREADSHEET_ID: '1yYgUtnecufyQPXiK_iGfMJziipnYNkH8SO3Z1P6gkKY',
  TEMPLATE_ID: '1VxiqdaIbW2ZaPEth3uqOqblaEC2QOC0t2u168f-R5CM',
  OUTPUT_FOLDER_ID: '1fz1KJNjaBRMaMx6kZF0tT6QNQr_xkRfo',

  SHEET_NAME: 'Receipts',

  STARTING_RECEIPT_NUMBER: 1,

  MAX_RECEIPTS_PER_RUN: 10,
  MAX_EMAILS_PER_RUN: 10,

  DATE_FORMAT: 'dd.MM.yyyy',

  MAIL_SUBJECT: 'Your TBARC Fee Receipt',
  MAIL_CONTENT: 'Thank you for your payment to TBARC. Please find your fee receipt attached.',

  
// Paste the deployed Apps Script Web App URL here (ends in /exec).
RECEIPT_WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbxOaTVaKYI_c9K6qN1Sv1QvZmZl57O8M1DYi-nGiTkyTHdhyttJxXJsiEfDx2to32CH/exec',
  RECEIPT_PAGE_BASE_URL: 'https://verify.tbarc.in/receipt/',

  EMAIL_NAME: 'TBARC India'
};


// ==========================================================
// COLUMN MAPPING
// ==========================================================

function receiptColumns(headers) {

  const names = [
    'Receipt_Number',
    'Issued_Date',
    'Transaction_Date',
    'Participant_Name',
    'Email',
    'Designation_Affiliation',
    'Programme',
    'Amount',
    'Payment_Mode',
    'Transaction_ID',
    'PDF_Link',
    'Generated',
    'Access_Token',
    'Verification_URL',
    'Access_Status',
    'Email_Status'
  ];

  const missing = names.filter(n => headers.indexOf(n) < 0);

  if (missing.length) {
    throw new Error('Missing columns: ' + missing.join(', '));
  }

  const c = {};

  names.forEach(n => {
    c[n] = headers.indexOf(n);
  });

  return c;
}


// ==========================================================
// RECEIPT NUMBER GENERATION
// ==========================================================

function receiptId(n) {
  return 'TBARC-FR-' + String(n).padStart(3, '0');
}


function nextReceiptNumber(data, idCol) {

  let max = CONFIG.STARTING_RECEIPT_NUMBER - 1;
  const prefix = 'TBARC-FR-';

  for (let i = 1; i < data.length; i++) {

    const id = String(data[i][idCol] || '').trim();

    if (/^TBARC-FR-\d{3}$/.test(id)) {

      const n = Number(id.slice(prefix.length));

      if (Number.isFinite(n)) {
        max = Math.max(max, n);
      }
    }
  }

  return Math.max(CONFIG.STARTING_RECEIPT_NUMBER, max + 1);
}


// ==========================================================
// DATE FORMATTING
// ==========================================================

function receiptDate(value, format) {

  if (!value) return '';

  const d = value instanceof Date ? value : new Date(value);

  if (isNaN(d.getTime())) return String(value);

  return Utilities.formatDate(
    d,
    Session.getScriptTimeZone(),
    format
  );
}


// ==========================================================
// PRIVATE RECEIPT LINK + TOKEN HELPERS (NO FIREBASE STORAGE)
// ==========================================================

function receiptVerificationUrl(token) {
  if (!token) throw new Error('Missing private receipt token.');
  if (!CONFIG.RECEIPT_PAGE_BASE_URL || CONFIG.RECEIPT_PAGE_BASE_URL.indexOf('https://verify.tbarc.in/receipt/') !== 0) {
    throw new Error('Set RECEIPT_PAGE_BASE_URL to the GitHub Pages receipt page URL.');
  }
  return CONFIG.RECEIPT_PAGE_BASE_URL + '?token=' + encodeURIComponent(token);
}

function createReceiptAccessToken() {
  // Two UUIDs provide a long, unguessable token. Token is stored only in the private sheet.
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
}

function revokeReceiptAccess(token) {
  if (!token) throw new Error('Provide the Access_Token from the Receipts sheet.');
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  const c = receiptColumns(data[0]);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][c.Access_Token] || '').trim() === token) {
      sheet.getRange(i + 1, c.Access_Status + 1).setValue('REVOKED');
      return true;
    }
  }
  throw new Error('No matching receipt token was found.');
}

// ==========================================================
// PDF FILE NAME
// ==========================================================

function receiptPdfName(id) {
  return id + '.pdf';
}


// ==========================================================
// HTML ESCAPING
// ==========================================================

function receiptEscape(value) {

  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


// ==========================================================
// AMOUNT IN WORDS (INDIAN NUMBERING SYSTEM)
// ==========================================================

function amountToWordsIndian(value) {

  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven',
    'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
    'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen',
    'Nineteen'
  ];

  const tens = [
    '', '', 'Twenty', 'Thirty', 'Forty', 'Fifty',
    'Sixty', 'Seventy', 'Eighty', 'Ninety'
  ];

  function belowThousand(number) {
    let words = [];

    if (number >= 100) {
      words.push(ones[Math.floor(number / 100)] + ' Hundred');
      number %= 100;
    }

    if (number >= 20) {
      let part = tens[Math.floor(number / 10)];
      if (number % 10) part += ' ' + ones[number % 10];
      words.push(part);
    } else if (number > 0) {
      words.push(ones[number]);
    }

    return words.join(' ');
  }

  function wholeNumberToWords(number) {
    if (number === 0) return 'Zero';

    const units = [
      { value: 10000000, name: 'Crore' },
      { value: 100000, name: 'Lakh' },
      { value: 1000, name: 'Thousand' },
      { value: 1, name: '' }
    ];

    const parts = [];

    units.forEach(unit => {
      const group = Math.floor(number / unit.value);

      if (group > 0) {
        parts.push(
          belowThousand(group) +
          (unit.name ? ' ' + unit.name : '')
        );
        number %= unit.value;
      }
    });

    return parts.join(' ');
  }

  const cleaned = String(value == null ? '' : value)
    .replace(/[,₹\s]/g, '');

  const amount = Number(cleaned);

  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Invalid receipt amount: ' + value);
  }

  const rupees = Math.floor(amount + 0.000001);
  const paise = Math.round((amount - rupees) * 100);

  let result = wholeNumberToWords(rupees) + ' Rupees';

  if (paise > 0) {
    result += ' and ' + wholeNumberToWords(paise) + ' Paise';
  }

  return result + ' Only';
}


// ==========================================================
// GENERATE RECEIPTS
// ==========================================================

function generateReceipts() {

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {

    const sheet = SpreadsheetApp
      .openById(CONFIG.SPREADSHEET_ID)
      .getSheetByName(CONFIG.SHEET_NAME);

    if (!sheet) {
      throw new Error('Receipts sheet tab not found.');
    }

    const folder = DriveApp.getFolderById(CONFIG.OUTPUT_FOLDER_ID);
    const data = sheet.getDataRange().getValues();

    if (data.length < 2) {
      SpreadsheetApp.getUi().alert('No form responses found.');
      return;
    }

    const c = receiptColumns(data[0]);

    let next = nextReceiptNumber(data, c.Receipt_Number);

    let success = 0;
    let failed = 0;
    let processed = 0;

    for (
      let i = 1;
      i < data.length && processed < CONFIG.MAX_RECEIPTS_PER_RUN;
      i++
    ) {

      const r = data[i];

      if (String(r[c.Generated] || '').trim() === 'YES') {
        continue;
      }

      const name = String(r[c.Participant_Name] || '').trim();
      const email = String(r[c.Email] || '').trim();
      const affiliation = String(r[c.Designation_Affiliation] || '').trim();
      const amount = String(r[c.Amount] || '').trim();
      const mode = String(r[c.Payment_Mode] || '').trim();
      const transactionId = String(r[c.Transaction_ID] || '').trim();

      if (!name || !email || !amount || !mode) {
        continue;
      }

      processed++;

      let copy = null;

      try {

        if (!r[c.Issued_Date]) {
          throw new Error('Enter Issued_Date manually before generation.');
        }

        const issued = receiptDate(
          r[c.Issued_Date],
          CONFIG.DATE_FORMAT
        );

        const transactionDate = receiptDate(
          r[c.Transaction_Date],
          CONFIG.DATE_FORMAT
        );

        const amountWords = amountToWordsIndian(r[c.Amount]);

        let id = String(r[c.Receipt_Number] || '').trim();

        if (!id) {

          id = receiptId(next++);

          sheet
            .getRange(i + 1, c.Receipt_Number + 1)
            .setValue(id);
        }

        // Create or reuse a unique, unguessable receipt access token.
        let accessToken = String(r[c.Access_Token] || '').trim();
        if (!accessToken || String(r[c.Access_Status] || '').trim() === 'REVOKED') {
          accessToken = createReceiptAccessToken();
          sheet.getRange(i + 1, c.Access_Token + 1).setValue(accessToken);
        }
        const verificationUrl = receiptVerificationUrl(accessToken);
        sheet.getRange(i + 1, c.Verification_URL + 1).setValue(verificationUrl);

        // QR code opens the token-protected receipt verification page.
        const qr = createReceiptQr(verificationUrl);

        // Copy Google Slides template
        copy = DriveApp
          .getFileById(CONFIG.TEMPLATE_ID)
          .makeCopy('TEMP_' + id, folder);

        const deck = SlidesApp.openById(copy.getId());

        // Replace placeholders
        deck.replaceAllText('[RECEIPT_NUMBER]', id);
        deck.replaceAllText('[ISSUED_DATE]', issued);
        deck.replaceAllText('[TRANSACTION_DATE]', transactionDate);
        deck.replaceAllText('[PARTICIPANT_NAME]', name);
        deck.replaceAllText('[EMAIL]', email);
        deck.replaceAllText('[DESIGNATION_AFFILIATION]', affiliation);
        deck.replaceAllText('[AMOUNT]', amount);
        deck.replaceAllText('[DESCRIPTION]', amountWords);
        deck.replaceAllText('[PAYMENT_MODE]', mode);
        deck.replaceAllText('[TRANSACTION_ID]', transactionId);

        // Programme details are entered manually in Slides.

        // Insert QR code
        insertReceiptQr(deck, qr);

        deck.saveAndClose();

        // Create PDF
        const pdf = folder.createFile(
          copy.getAs(MimeType.PDF).setName(receiptPdfName(id))
        );

        // PDF remains in the restricted Drive folder. The Web App serves it only
        // after validating the secret token and ACTIVE status in this sheet.

        sheet.getRange(i + 1, c.PDF_Link + 1).setValue(pdf.getUrl());
        sheet.getRange(i + 1, c.Access_Status + 1).setValue('ACTIVE');
        sheet.getRange(i + 1, c.Generated + 1).setValue('YES');

        success++;

      } catch (e) {

        sheet
          .getRange(i + 1, c.Generated + 1)
          .setValue('ERROR: ' + e.message);

        failed++;

      } finally {

        if (copy) {
          copy.setTrashed(true);
        }
      }
    }

    Logger.log(
  'Receipt generation completed.\n' +
  'Successful: ' + success + '\n' +
  'Failed: ' + failed + '\n' +
  'Processed: ' + processed +
  '\nRun again for the next batch.'
);

  } finally {

    lock.releaseLock();

  }
}


// ==========================================================
// SEND RECEIPT EMAILS
// ==========================================================

function sendReceiptEmails() {

  const sheet = SpreadsheetApp
    .openById(CONFIG.SPREADSHEET_ID)
    .getSheetByName(CONFIG.SHEET_NAME);

  if (!sheet) {
    throw new Error('Receipts sheet tab not found.');
  }

  const folder = DriveApp.getFolderById(CONFIG.OUTPUT_FOLDER_ID);
  const data = sheet.getDataRange().getValues();

  if (data.length < 2) return;

  const c = receiptColumns(data[0]);

  let sent = 0;
  let failed = 0;
  let processed = 0;

  for (
    let i = 1;
    i < data.length && processed < CONFIG.MAX_EMAILS_PER_RUN;
    i++
  ) {

    const r = data[i];

    if (String(r[c.Generated] || '').trim() !== 'YES') {
      continue;
    }

    if (String(r[c.Email_Status] || '').trim() === 'SENT') {
      continue;
    }

    const name = String(r[c.Participant_Name] || '').trim();
    const email = String(r[c.Email] || '').trim();
    const id = String(r[c.Receipt_Number] || '').trim();

    if (!name || !email || !id) {
      continue;
    }

    processed++;

    try {

      const files = folder.getFilesByName(receiptPdfName(id));

      if (!files.hasNext()) {
        throw new Error('Receipt PDF not found.');
      }

      const pdf = files.next();

      const accessToken = String(r[c.Access_Token] || '').trim();
      const url = receiptVerificationUrl(accessToken);
      sheet.getRange(i + 1, c.Verification_URL + 1).setValue(url);
      if (!accessToken || !url || String(r[c.Access_Status] || '').trim() !== 'ACTIVE') {
        throw new Error('Private receipt link is not active. Generate/upload the receipt first.');
      }

      const issued = receiptDate(
        r[c.Issued_Date],
        CONFIG.DATE_FORMAT
      );

      const html = `
        <div style="
          font-family:Arial,sans-serif;
          max-width:600px;
          margin:auto;
          padding:24px;
          color:#333;
          line-height:1.6;
        ">

          <div style="
            background:#173f35;
            color:#ffffff;
            padding:22px;
            text-align:center;
          ">
            <h2 style="margin:0;">TBARC India</h2>
            <p style="margin:6px 0 0;">
              Tropical Biodiversity Action and Research Centre
            </p>
          </div>

          <div style="padding:20px 5px;">

            <p>Dear <strong>${receiptEscape(name)}</strong>,</p>

            <p>${receiptEscape(CONFIG.MAIL_CONTENT)}</p>

            <div style="
              background:#f5f7f5;
              padding:16px;
              border-radius:6px;
              margin:20px 0;
            ">
              <p style="margin:5px 0;">
                <strong>Receipt Number:</strong>
                ${receiptEscape(id)}
              </p>

              <p style="margin:5px 0;">
                <strong>Issued Date:</strong>
                ${receiptEscape(issued)}
              </p>

              <p style="margin:5px 0;">
                <strong>Amount:</strong>
                ${receiptEscape(r[c.Amount])}
              </p>
            </div>

            <p>Your fee receipt is attached to this email as a PDF.</p>

            <div style="text-align:center;margin:30px 0;">

              <a href="${receiptEscape(url)}"
                 style="
                   display:inline-block;
                   background:#173f35;
                   color:#ffffff;
                   padding:14px 30px;
                   text-decoration:none;
                   border-radius:6px;
                   font-size:15px;
                   font-weight:bold;
                   font-family:Arial,sans-serif;
                 ">
                VERIFY RECEIPT
              </a>

            </div>

            <p style="font-size:13px;color:#666;">
              You can use the button above to verify your receipt online.
            </p>

            <p>
              Warm regards,<br>
              <strong>TBARC India</strong>
            </p>

          </div>

        </div>
      `;

      const plainBody =
        'Dear ' + name + ',\n\n' +
        CONFIG.MAIL_CONTENT +
        '\n\nReceipt Number: ' + id +
        '\nIssued Date: ' + issued +
        '\nAmount: ' + r[c.Amount] +
        '\n\nVerify your receipt: ' + url +
        '\n\nWarm regards,\nTBARC India';

      MailApp.sendEmail({

        to: email,

        subject: CONFIG.MAIL_SUBJECT,

        body: plainBody,

        htmlBody: html,

        attachments: [pdf.getBlob()],

        name: CONFIG.EMAIL_NAME

      });

      sheet
        .getRange(i + 1, c.Email_Status + 1)
        .setValue('SENT');

      sent++;

    } catch (e) {

      sheet
        .getRange(i + 1, c.Email_Status + 1)
        .setValue('ERROR: ' + e.message);

      failed++;

    }
  }

  Logger.log(
    'Receipt emails completed. Sent: ' + sent +
    ', Failed: ' + failed +
    ', Processed: ' + processed +
    '. Run again for the next batch if pending emails remain.'
  );
}


// ==========================================================
// EXPORT COMMON VERIFICATION CSV
// Exact seven-column format
// Subject and Remarks are intentionally blank
// ==========================================================

function exportReceiptFirebaseCSV() {

  const sheet = SpreadsheetApp
    .openById(CONFIG.SPREADSHEET_ID)
    .getSheetByName(CONFIG.SHEET_NAME);

  if (!sheet) {
    throw new Error('Receipts sheet tab not found.');
  }

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) {
    SpreadsheetApp.getUi().alert('No receipt records found.');
    return;
  }

  const c = receiptColumns(data[0]);

  const rows = [[
    'Document number',
    'Name',
    'Designation / Affiliation',
    'Subject',
    'Issued date',
    'Validity',
    'Remarks'
  ]];

  for (let i = 1; i < data.length; i++) {

    const r = data[i];

    if (String(r[c.Generated] || '').trim() !== 'YES') {
      continue;
    }

    const id = String(r[c.Receipt_Number] || '').trim();
    const name = String(r[c.Participant_Name] || '').trim();

    if (!id || !name) {
      continue;
    }

    const affiliation = String(
      r[c.Designation_Affiliation] || ''
    ).trim();

    const issuedDate = receiptDate(
      r[c.Issued_Date],
      'yyyy-MM-dd'
    );

    // Subject and Remarks will be entered manually later.
    rows.push([
      id,
      name,
      affiliation,
      '',
      issuedDate,
      '',
      ''
    ]);
  }

  if (rows.length === 1) {

    SpreadsheetApp.getUi().alert(
      'No generated receipt records available for export.'
    );

    return;
  }

  const csv = rows.map(row => {

    return row.map(value => {

      return '"' +
        String(value == null ? '' : value).replace(/"/g, '""') +
        '"';

    }).join(',');

  }).join('\r\n');

  const stamp = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    'yyyyMMdd_HHmmss'
  );

  const file = DriveApp
    .getFolderById(CONFIG.OUTPUT_FOLDER_ID)
    .createFile(
      'TBARC_Receipt_Verification_Import_' + stamp + '.csv',
      '\uFEFF' + csv,
      MimeType.CSV
    );

  SpreadsheetApp.getUi().alert(
    'Common verification CSV created.\n' +
    'Records: ' + (rows.length - 1) +
    '\nFile: ' + file.getName() +
    '\n' + file.getUrl()
  );
}


// ==========================================================
// CREATE QR CODE
// ==========================================================

function createReceiptQr(url) {

  const qrUrl =
    'https://quickchart.io/qr?text=' +
    encodeURIComponent(url) +
    '&size=300&margin=2&format=png';

  const response = UrlFetchApp.fetch(qrUrl, {
    muteHttpExceptions: true,
    followRedirects: true
  });

  if (response.getResponseCode() !== 200) {
    throw new Error(
      'QR service returned HTTP ' + response.getResponseCode()
    );
  }

  const blob = response.getBlob();

  if (!blob.getContentType().startsWith('image/')) {
    throw new Error('QR service did not return an image.');
  }

  return blob.setName('TBARC_Receipt_QR.png');
}


// ==========================================================
// INSERT QR CODE INTO GOOGLE SLIDES
// ==========================================================

function insertReceiptQr(presentation, qrBlob) {

  let inserted = false;

  presentation.getSlides().forEach(slide => {

    slide.getShapes().forEach(shape => {

      let text = '';

      try {
        text = shape.getText().asString();
      } catch (e) {
        return;
      }

      if (!text.includes('[QR_CODE]')) {
        return;
      }

      const left = shape.getLeft();
      const top = shape.getTop();
      const width = shape.getWidth();
      const height = shape.getHeight();

      shape.remove();

      slide.insertImage(
        qrBlob,
        left,
        top,
        width,
        height
      );

      inserted = true;
    });
  });

  if (!inserted) {
    throw new Error(
      'QR_CODE placeholder not found in a normal Slides text box.'
    );
  }
}


// ==========================================================
// OPTIONAL SHEET MENU: REVOKE SELECTED RECEIPT LINK
// ==========================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('TBARC Receipts')
    .addItem('Revoke selected receipt link', 'revokeSelectedReceiptLink')
    .addToUi();
}

function revokeSelectedReceiptLink() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('Receipts sheet tab not found.');
  const rowNumber = sheet.getActiveRange().getRow();
  if (rowNumber < 2) throw new Error('Select a receipt data row first.');
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const c = receiptColumns(headers);
  const token = String(sheet.getRange(rowNumber, c.Access_Token + 1).getValue() || '').trim();
  if (!token) throw new Error('No access token exists in the selected row.');
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert('Revoke receipt link?', 'The link for this receipt will stop working. Downloaded PDF copies cannot be recalled.', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  revokeReceiptAccess(token);
  sheet.getRange(rowNumber, c.Access_Status + 1).setValue('REVOKED');
  ui.alert('Receipt verification link revoked.');
}


// ==========================================================
// PRIVATE RECEIPT VIEWER WEB APP
// Deploy as: Execute as ME; Who has access: ANYONE.
// Do not share the Drive output folder or its PDF files publicly.
// ==========================================================

function doGet(e) {
  const params = (e && e.parameter) || {};

  // JSONP endpoint used by the GitHub Pages receipt page.
  // The callback is deliberately fixed to prevent arbitrary callback injection.
  if (String(params.action || '') === 'receipt') {
    const callback = String(params.callback || '');
    if (callback !== 'TBARCReceiptCallback') {
      return ContentService.createTextOutput('/* Invalid callback */')
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    const payload = getReceiptVerificationData_(String(params.token || '').trim());
    return ContentService.createTextOutput(callback + '(' + JSON.stringify(payload) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  // Backward-compatible direct Apps Script receipt page for older links.
  const token = String(params.token || '').trim();
  if (!token || token.length < 40) {
    return receiptMessagePage_('Invalid receipt link', 'The verification link is incomplete or invalid.');
  }
  const result = getReceiptVerificationData_(token);
  if (!result.ok) return receiptMessagePage_(result.title, result.message);

  const template = HtmlService.createTemplateFromFile('ReceiptView');
  template.receiptNumber = result.receipt.receiptNumber;
  template.participantName = result.receipt.participantName;
  template.email = result.receipt.email;
  template.issuedDate = result.receipt.issuedDate;
  template.purpose = result.receipt.purpose;
  template.amount = result.receipt.amount;
  template.paymentMode = result.receipt.paymentMode;
  template.transactionId = result.receipt.transactionId;
  template.transactionDate = result.receipt.transactionDate;
  return template.evaluate()
    .setTitle('TBARC Receipt Verification - ' + result.receipt.receiptNumber)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getReceiptVerificationData_(token) {
  if (!token || token.length < 40) {
    return { ok: false, title: 'Invalid receipt link', message: 'The verification link is incomplete or invalid.' };
  }
  try {
    const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) throw new Error('Receipt register unavailable.');
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, title: 'Receipt not found', message: 'No matching receipt is available.' };
    }
    const c = receiptColumns(data[0]);
    let match = null;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][c.Access_Token] || '').trim() === token) {
        match = data[i];
        break;
      }
    }
    if (!match) {
      return { ok: false, title: 'Receipt not found', message: 'This verification link is invalid or no longer available.' };
    }
    if (String(match[c.Access_Status] || '').trim().toUpperCase() !== 'ACTIVE') {
      return { ok: false, title: 'Receipt link revoked', message: 'This receipt verification link has been revoked by TBARC. Please contact the issuing organisation if you need assistance.' };
    }
    if (String(match[c.Generated] || '').trim() !== 'YES') {
      return { ok: false, title: 'Receipt unavailable', message: 'The receipt has not been generated or is temporarily unavailable.' };
    }
    return {
      ok: true,
      receipt: {
        receiptNumber: String(match[c.Receipt_Number] || ''),
        participantName: String(match[c.Participant_Name] || ''),
        email: String(match[c.Email] || ''),
        issuedDate: receiptDate(match[c.Issued_Date], CONFIG.DATE_FORMAT),
        purpose: String(match[c.Programme] || ''),
        amount: String(match[c.Amount] || ''),
        paymentMode: String(match[c.Payment_Mode] || ''),
        transactionId: String(match[c.Transaction_ID] || ''),
        transactionDate: receiptDate(match[c.Transaction_Date], CONFIG.DATE_FORMAT)
      }
    };
  } catch (err) {
    console.error(err);
    return { ok: false, title: 'Unable to verify receipt', message: 'Please try again later or contact TBARC.' };
  }
}

function receiptMessagePage_(heading, message) {
  const safeHeading = receiptEscape(heading);
  const safeMessage = receiptEscape(message);
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>body{font-family:Arial,sans-serif;background:#f4f7f5;margin:0;padding:24px;color:#24352e}.card{max-width:560px;margin:8vh auto;background:#fff;padding:30px;border-radius:12px;box-shadow:0 4px 22px #0001}h2{color:#173f35}</style></head>' +
    '<body><main class="card"><h2>' + safeHeading + '</h2><p>' + safeMessage + '</p><p>TBARC India</p></main></body></html>'
  ).setTitle('TBARC Receipt Verification');
}
