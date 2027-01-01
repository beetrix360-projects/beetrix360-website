import "server-only";
import { putDbItem, queryDbByPk } from "./db";
import { buildLeadEmail } from "./inquiry";
import { isSmtpConfigured, sendLeadEmail } from "./mailer";
import type { LeadInquiry } from "./types";

export type { LeadInquiry };

export const LEADS_TARGET_EMAIL =
  process.env.LEAD_TO || process.env.SMTP_USER || "leads@beetrix360.com";

/**
 * Persists the lead inquiry in DynamoDB / local store and sends a notification
 * email via Zoho Mail SMTP (Nodemailer) with Reply-To set to the visitor.
 */
export async function sendLeadInquiry(data: {
  name: string;
  email: string;
  whatsapp?: string;
  website?: string;
  goal?: string;
  budget?: string;
  notes?: string;
  pageUrl?: string;
  sectionName?: string;
  buttonName?: string;
}): Promise<{
  success: boolean;
  id: string;
  saved: boolean;
  emailSent: boolean;
  message?: string;
}> {
  const id = `lead_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const createdAt = new Date().toISOString();

  const record: LeadInquiry = {
    id,
    name: data.name?.trim() || "Website Visitor",
    email: data.email?.trim() || "",
    whatsapp: data.whatsapp?.trim() || undefined,
    website: data.website?.trim() || undefined,
    goal: data.goal?.trim() || undefined,
    budget: data.budget?.trim() || undefined,
    notes: data.notes?.trim() || undefined,
    pageUrl: data.pageUrl?.trim() || undefined,
    sectionName: data.sectionName?.trim() || undefined,
    buttonName: data.buttonName?.trim() || undefined,
    status: "new",
    createdAt,
  };

  let emailSent = false;
  let emailError = "";

  if (isSmtpConfigured()) {
    try {
      const mail = buildLeadEmail(record);
      await sendLeadEmail({
        replyTo: record.email,
        ...mail,
      });
      emailSent = true;
    } catch (err: any) {
      emailError = err?.message || "SMTP error while sending lead email";
      console.error("[inquiry] email failed:", emailError);
    }
  } else {
    console.info(
      "[Lead Inquiry]: SMTP not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS to send emails via Zoho Mail."
    );
  }

  record.emailSent = emailSent;
  if (emailError) record.emailError = emailError;

  // Persist to DB store under "INQUIRY" partition key
  let saved = false;
  try {
    await putDbItem("INQUIRY", id, record);
    saved = true;
  } catch (err) {
    console.error("[Lead Inquiry DB Save Error]:", err);
  }

  const target = process.env.LEAD_TO || process.env.SMTP_USER || "leads@beetrix360.com";

  return {
    success: saved || emailSent,
    id,
    saved,
    emailSent,
    message: emailSent
      ? `Inquiry sent to ${target}`
      : saved
        ? isSmtpConfigured()
          ? "Inquiry saved in database (email delivery failed)"
          : "Inquiry saved in database (SMTP pending)"
        : "Failed to save or email inquiry",
  };
}

/**
 * Returns all lead inquiries for admin viewing.
 */
export async function getLeadInquiries(): Promise<LeadInquiry[]> {
  try {
    const list = await queryDbByPk<LeadInquiry>("INQUIRY");
    return (list || []).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}
