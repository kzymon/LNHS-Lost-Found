// utils/mailer.js  |  optional email to the student after a return is approved
const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
    });
  }
  return transporter;
}

// Never throws. Returns { sent: true } or { sent: false, reason }.
async function sendReturnedEmail({ to, studentName, itemName, referenceId }) {
  const mailer = getTransporter();
  if (!mailer) return { sent: false, reason: 'Email is not set up (EMAIL_USER / EMAIL_PASS).' };
  if (!to) return { sent: false, reason: 'The student has no email address.' };

  try {
    await mailer.sendMail({
      from: process.env.EMAIL_USER,
      to,
      subject: 'Your lost item has been returned',
      text:
        `Hello ${studentName || 'there'},\n\n` +
        `Your item "${itemName || 'lost item'}" has been marked as returned by the ` +
        `Lawaan NHS Lost & Found office.\n\n` +
        (referenceId ? `Reference ID: ${referenceId}\n\n` : '') +
        `Thank you!`
    });
    return { sent: true };
  } catch (error) {
    console.error('Email error:', error.message);
    return { sent: false, reason: 'The email could not be sent.' };
  }
}

module.exports = { sendReturnedEmail };
