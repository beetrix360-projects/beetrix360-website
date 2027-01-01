import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS
  );
}

let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: required("SMTP_HOST"),
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: {
        user: required("SMTP_USER"),
        pass: required("SMTP_PASS"),
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transporter;
}

export async function sendLeadEmail(mail: {
  replyTo: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const mailbox = required("SMTP_USER");
  await getTransporter().sendMail({
    from: {
      name: process.env.EMAIL_FROM_NAME || "BeeTrix360 Website",
      address: mailbox,
    },
    to: process.env.LEAD_TO || mailbox,
    replyTo: mail.replyTo,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  });
}
