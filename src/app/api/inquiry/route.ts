import { NextRequest, NextResponse } from "next/server";
import { sendLeadInquiry, getLeadInquiries } from "@/lib/email-service";
import { inquirySchema } from "@/lib/inquiry";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return (await req.json()) as Record<string, unknown>;
  }
  if (
    contentType.includes("multipart/form-data") ||
    contentType.includes("application/x-www-form-urlencoded")
  ) {
    const formData = await req.formData();
    const raw = Object.fromEntries(formData.entries());
    return {
      ...raw,
      whatsapp: raw.whatsapp || raw.phone || "",
      website: raw.website || raw.domain || "",
      goal: raw.goal || raw.notes || "",
      notes: raw.notes || raw.message || "",
    };
  }
  return (await req.json()) as Record<string, unknown>;
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = inquirySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please check your name and email." },
      { status: 400 }
    );
  }

  const lead = parsed.data;

  // Spam trap filled in: answer normally, but save/send nothing.
  if (lead.fax_number) {
    return NextResponse.json({ success: true, ok: true }, { status: 200 });
  }

  try {
    const result = await sendLeadInquiry({
      name: lead.name,
      email: lead.email,
      whatsapp: lead.whatsapp || undefined,
      website: lead.website || undefined,
      goal: lead.goal || undefined,
      budget: lead.budget || undefined,
      notes: lead.notes || undefined,
      pageUrl: lead.pageUrl || req.headers.get("referer") || "https://www.beetrix360.com",
      sectionName: lead.sectionName || "Website Form",
      buttonName: lead.buttonName || "Submit",
    });

    if (!result.saved && !result.emailSent) {
      return NextResponse.json(
        { error: "We could not send your request. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json(result, { status: 200 });
  } catch (err: any) {
    console.error("[API /api/inquiry Error]:", err);
    return NextResponse.json(
      { error: "We could not send your request. Please try again." },
      { status: 500 }
    );
  }
}

export async function GET() {
  // Only authenticated admins can fetch full list
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const inquiries = await getLeadInquiries();
  return NextResponse.json({ inquiries }, { status: 200 });
}
