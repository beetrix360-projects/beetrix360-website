import { z } from "zod";

const text = (max: number) => z.string().trim().max(max).default("");

export const inquirySchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(200),
  whatsapp: text(40),
  website: text(300),
  goal: text(120),
  budget: text(120),
  notes: text(4000),
  pageUrl: text(500),
  sectionName: text(200),
  buttonName: text(200),
  // Hidden spam trap. Real visitors never fill this in.
  fax_number: text(200),
});

export type Inquiry = z.infer<typeof inquirySchema>;

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

export function buildLeadEmail(lead: {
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
}) {
  const rows: [string, string][] = [
    ["Name", lead.name],
    ["Email", lead.email],
    ["WhatsApp", lead.whatsapp || ""],
    ["Website", lead.website || ""],
    ["Goal", lead.goal || ""],
    ["Budget", lead.budget || ""],
    ["Message", lead.notes || ""],
    ["Page", lead.pageUrl || ""],
    ["Section", lead.sectionName || ""],
    ["Button", lead.buttonName || ""],
  ].filter(([, value]) => Boolean(value)) as [string, string][];

  const htmlRows = rows
    .map(
      ([label, value]) =>
        `<tr><td width="30%" valign="top" style="padding:10px;border-bottom:1px solid #e5e5e5;font-weight:bold;">${escapeHtml(label)}</td>` +
        `<td valign="top" style="padding:10px;border-bottom:1px solid #e5e5e5;">${escapeHtml(value).replace(/\r?\n/g, "<br>")}</td></tr>`
    )
    .join("");

  return {
    subject: oneLine(
      `New website lead: ${lead.name}${lead.goal ? ` (${lead.goal})` : ""}`
    ),
    text: [
      ...rows.map(([label, value]) => `${label}: ${value}`),
      "",
      "Reply to this email to answer the client.",
    ].join("\n"),
    html:
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:Arial,sans-serif;font-size:14px;color:#222222;">` +
      `<tr><td colspan="2" style="padding:20px 10px;font-size:20px;font-weight:bold;">New website lead</td></tr>` +
      htmlRows +
      `<tr><td colspan="2" style="padding:16px 10px;color:#666666;">Reply to this email to answer the client.</td></tr></table>`,
  };
}
