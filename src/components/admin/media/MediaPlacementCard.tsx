"use client";

import React, { useState, useRef } from "react";
import type { MediaPlaceholderSlotView, MediaSourceType, MediaType } from "@/lib/types";

interface MediaPlacementCardProps {
  slot: MediaPlaceholderSlotView;
  categoryLabel: string;
  /** When false (editor role), the Remove / Delete buttons are hidden entirely. */
  canDelete?: boolean;
  onSaved: (updatedSlot: MediaPlaceholderSlotView, applyScope: "page" | "category" | "all", updatedCount: number) => void;
  onReset: (slotId: string) => void;
}

export function MediaPlacementCard({
  slot,
  categoryLabel,
  canDelete = true,
  onSaved,
  onReset,
}: MediaPlacementCardProps) {
  const [mediaType, setMediaType] = useState<MediaType>(slot.mediaType || "IMAGE");
  const [sourceType, setSourceType] = useState<MediaSourceType>(slot.sourceType || "UPLOAD");
  const [mediaUrl, setMediaUrl] = useState<string>(slot.mediaUrl || "");
  const [altText, setAltText] = useState<string>(slot.altText || slot.defaultAltText || "");
  const [seoTitle, setSeoTitle] = useState<string>(slot.seoTitle || "");
  const [seoDescription, setSeoDescription] = useState<string>(slot.seoDescription || "");
  const [seoExpanded, setSeoExpanded] = useState<boolean>(
    Boolean(slot.seoTitle || slot.seoDescription)
  );
  const [applyScope, setApplyScope] = useState<"page" | "category" | "all">("page");

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync state when switching page tabs
  React.useEffect(() => {
    setMediaType(slot.mediaType || "IMAGE");
    setSourceType(slot.sourceType || "UPLOAD");
    setMediaUrl(slot.mediaUrl || "");
    setAltText(slot.altText || slot.defaultAltText || "");
    setSeoTitle(slot.seoTitle || "");
    setSeoDescription(slot.seoDescription || "");
    setSeoExpanded(Boolean(slot.seoTitle || slot.seoDescription));
    setApplyScope("page");
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [slot]);

  async function handleFileUpload(file: File) {
    setErrorMsg(null);
    setSuccessMsg(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/admin/media-placements/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "File upload failed");
      }

      setMediaUrl(data.url);
      setSourceType("UPLOAD");
      if (data.mediaType === "VIDEO" || data.mediaType === "IMAGE") {
        setMediaType(data.mediaType);
      }
      setSuccessMsg("File uploaded — click Save Placement to publish.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function onFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      handleFileUpload(file);
    }
    e.target.value = "";
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileUpload(file);
    }
  }

  async function handleSave() {
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedUrl = mediaUrl.trim();
    const trimmedAlt = altText.trim();

    if (!trimmedUrl) {
      setErrorMsg("Please upload a file or enter a valid external media URL first.");
      return;
    }
    if (!trimmedAlt) {
      setErrorMsg("ALT text is required for accessibility and search engine indexing.");
      return;
    }

    setSaving(true);
    const controller = new AbortController();
    // Abort if the server stalls so the user gets a clear message instead of
    // a raw browser network error (e.g. QUIC_NETWORK_IDLE_TIMEOUT).
    const timeoutId = window.setTimeout(() => controller.abort(), 45_000);
    try {
      let res: Response;
      let data: any = null;
      let attempt = 0;

      for (;;) {
        attempt++;
        try {
          res = await fetch(
            `/api/admin/media-placements/${encodeURIComponent(slot.id)}`,
            {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                pageSlug: slot.pageSlug,
                placeholderKey: slot.placeholderKey,
                label: slot.label,
                mediaType,
                sourceType,
                mediaUrl: trimmedUrl,
                altText: trimmedAlt,
                seoTitle: seoTitle.trim(),
                seoDescription: seoDescription.trim(),
                dimensions: slot.dimensions,
                applyScope,
              }),
              signal: controller.signal,
            }
          );
          try {
            data = await res.json();
          } catch {
            data = null; // Non-JSON body (proxy error page, empty response, ...)
          }
          break;
        } catch (err: any) {
          // One automatic retry for transient network failures (dropped
          // connection / QUIC idle timeout). PUT is idempotent, so retrying
          // the same payload is safe.
          const isNetworkError = err instanceof TypeError;
          if (isNetworkError && attempt === 1) continue;
          throw err;
        }
      }

      if (!res!.ok) {
        throw new Error(
          data?.error || `Server error (${res!.status}) while saving the placement.`
        );
      }
      if (!data?.placement) {
        throw new Error("Unexpected response from the server. Please try again.");
      }

      const updatedSlot: MediaPlaceholderSlotView = {
        ...slot,
        ...data.placement,
        isConfigured: Boolean(data.placement.mediaUrl),
      };

      onSaved(updatedSlot, applyScope, data.updatedCount || 1);
      setSuccessMsg(
        data.updatedCount > 1
          ? `Saved & synced across ${data.updatedCount} pages!`
          : "Saved & indexed in page <head> + JSON-LD!"
      );
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setErrorMsg(
          "Save timed out — the server took too long to respond. Your change was NOT saved. Please try again."
        );
      } else if (err instanceof TypeError) {
        setErrorMsg(
          "Network error — could not reach the server. Your change was NOT saved. Please check your connection and try again."
        );
      } else {
        setErrorMsg(err?.message || "Failed to save placement");
      }
    } finally {
      window.clearTimeout(timeoutId);
      setSaving(false);
    }
  }

  async function handleRemoveMedia() {
    if (!canDelete) {
      setErrorMsg("Your role cannot delete or remove media placements.");
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setRemoving(true);
    try {
      const res = await fetch(
        `/api/admin/media-placements/${encodeURIComponent(slot.id)}`,
        {
          method: "DELETE",
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to reset media placement");
      }
      setMediaUrl("");
      onReset(slot.id);
      setSuccessMsg("Media cleared — reverted to placeholder.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to remove media");
    } finally {
      setRemoving(false);
    }
  }

  const altLength = altText.trim().length;
  const altStatusColor =
    altLength === 0
      ? "text-red-500"
      : altLength >= 30 && altLength <= 135
        ? "text-emerald-600"
        : "text-amber-600";

  const hasActiveMedia = Boolean(mediaUrl.trim());

  return (
    <div
      className={`rounded-2xl border transition-all duration-200 flex flex-col justify-between bg-white shadow-xs ${
        hasActiveMedia
          ? "border-emerald-200"
          : "border-neutral-200 hover:border-neutral-300"
      }`}
    >
      {/* Card Header */}
      <div className="p-4 border-b border-neutral-100 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-pink-50 text-bx-pink border border-pink-200">
              {slot.placeholderKey}
            </span>
            {slot.dimensions && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-neutral-100 text-neutral-500 border border-neutral-200">
                {slot.dimensions}
              </span>
            )}
            {slot.isCustomSlot && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-blue-50 text-blue-700 border border-blue-200">
                Custom
              </span>
            )}
          </div>
          <h3 className="text-sm font-semibold text-neutral-900 leading-snug break-words">
            {slot.label}
          </h3>
        </div>

        <span
          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
            hasActiveMedia
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-neutral-100 text-neutral-500 border border-neutral-200"
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              hasActiveMedia ? "bg-emerald-500" : "bg-neutral-400"
            }`}
          />
          {hasActiveMedia ? "Mapped" : "Empty"}
        </span>
      </div>

      {/* Live Preview Box */}
      <div className="p-4 space-y-3.5 flex-1">
        <div className="relative w-full h-44 rounded-xl overflow-hidden bg-neutral-50 border border-neutral-200 flex items-center justify-center group">
          {hasActiveMedia ? (
            mediaType === "VIDEO" ? (
              <video
                src={mediaUrl}
                controls
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={mediaUrl}
                alt={altText || slot.label}
                title={seoTitle || undefined}
                className="w-full h-full object-cover"
              />
            )
          ) : (
            <div className="text-center px-4 py-6">
              <div className="w-10 h-10 rounded-xl bg-white border border-neutral-200 flex items-center justify-center mx-auto mb-2 text-neutral-400 text-lg shadow-2xs">
                {mediaType === "VIDEO" ? "🎬" : "🖼️"}
              </div>
              <p className="text-xs font-medium text-neutral-600">{slot.label}</p>
              <p className="text-[11px] font-mono text-neutral-400 mt-0.5">
                {slot.dimensions || "1200 × 900"}
              </p>
            </div>
          )}

          {hasActiveMedia && (
            <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded bg-neutral-900/75 backdrop-blur-xs text-[10px] font-mono uppercase tracking-wider text-white">
                {mediaType} · {sourceType}
              </span>
            </div>
          )}
        </div>

        {/* Media Type & Source Mode Toggles */}
        <div className="grid grid-cols-2 gap-2">
          {/* Media Type Toggle: IMAGE vs VIDEO */}
          <div className="flex rounded-lg bg-neutral-100 p-1 border border-neutral-200">
            <button
              type="button"
              onClick={() => setMediaType("IMAGE")}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition ${
                mediaType === "IMAGE"
                  ? "bg-white text-neutral-900 shadow-2xs"
                  : "text-neutral-500 hover:text-neutral-800"
              }`}
            >
              Image
            </button>
            <button
              type="button"
              onClick={() => setMediaType("VIDEO")}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition ${
                mediaType === "VIDEO"
                  ? "bg-white text-neutral-900 shadow-2xs"
                  : "text-neutral-500 hover:text-neutral-800"
              }`}
            >
              Video
            </button>
          </div>

          {/* Source Type Toggle: UPLOAD vs URL */}
          <div className="flex rounded-lg bg-neutral-100 p-1 border border-neutral-200">
            <button
              type="button"
              onClick={() => setSourceType("UPLOAD")}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition ${
                sourceType === "UPLOAD"
                  ? "bg-bx-pink text-white shadow-2xs"
                  : "text-neutral-500 hover:text-neutral-800"
              }`}
            >
              Upload
            </button>
            <button
              type="button"
              onClick={() => setSourceType("URL")}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition ${
                sourceType === "URL"
                  ? "bg-bx-pink text-white shadow-2xs"
                  : "text-neutral-500 hover:text-neutral-800"
              }`}
            >
              URL
            </button>
          </div>
        </div>

        {/* File Upload Dropzone OR External URL Input */}
        {sourceType === "UPLOAD" ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(false);
            }}
            onDrop={onDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed p-3 text-center transition ${
              dragActive
                ? "border-bx-pink bg-pink-50"
                : "border-neutral-200 bg-neutral-50/70 hover:border-pink-300 hover:bg-pink-50/40"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.svg,.avif,.gif,.mp4,.webm,image/*,video/mp4,video/webm"
              onChange={onFileInputChange}
              className="hidden"
            />
            <div className="text-xs font-medium text-neutral-700">
              {uploading ? (
                <span className="text-bx-pink animate-pulse">
                  Uploading...
                </span>
              ) : (
                <>
                  <span className="text-bx-pink font-semibold">Click to upload</span>{" "}
                  or drag &amp; drop
                </>
              )}
            </div>
            <p className="text-[11px] text-neutral-400 mt-0.5">
              Images up to 15MB · Videos up to 60MB
            </p>
            {mediaUrl && (
              <p className="text-[11px] font-mono text-emerald-600 truncate mt-1.5 px-2">
                {mediaUrl}
              </p>
            )}
          </div>
        ) : (
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-600 mb-1">
              Media URL
            </label>
            <input
              type="url"
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder={
                mediaType === "VIDEO"
                  ? "https://cdn.example.com/video.mp4"
                  : "https://cdn.example.com/image.webp"
              }
              className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-bx-pink"
            />
          </div>
        )}

        {/* ALT Text Input */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600">
              ALT Text <span className="text-bx-pink">*</span>
            </label>
            <span className={`text-[11px] font-mono ${altStatusColor}`}>
              {altLength} chars
            </span>
          </div>
          <input
            type="text"
            value={altText}
            onChange={(e) => setAltText(e.target.value)}
            placeholder="Describe this image or video..."
            className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-bx-pink"
          />
        </div>

        {/* Expandable SEO Metadata */}
        <div className="rounded-xl border border-neutral-200 bg-neutral-50/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setSeoExpanded((prev) => !prev)}
            className="w-full px-3.5 py-2 flex items-center justify-between text-left text-xs font-medium text-neutral-700 hover:bg-neutral-100 transition"
          >
            <span>SEO Title &amp; Description</span>
            <span className="text-neutral-400 text-[11px] font-mono">
              {seoExpanded ? "Hide ▲" : "Edit ▼"}
            </span>
          </button>

          {seoExpanded && (
            <div className="p-3.5 pt-2 border-t border-neutral-200 space-y-2.5 bg-white">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                  SEO Title
                </label>
                <input
                  type="text"
                  value={seoTitle}
                  onChange={(e) => setSeoTitle(e.target.value)}
                  placeholder={`${slot.label} | Beetrix360`}
                  className="w-full px-3 py-1.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                  Caption / Description
                </label>
                <textarea
                  rows={2}
                  value={seoDescription}
                  onChange={(e) => setSeoDescription(e.target.value)}
                  placeholder="Optional context for structured data..."
                  className="w-full px-3 py-1.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-emerald-500 resize-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Apply Scope Selector */}
        {slot.pageSlug !== "home" && (
          <div>
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
              Apply To
            </label>
            <select
              value={applyScope}
              onChange={(e) =>
                setApplyScope(e.target.value as "page" | "category" | "all")
              }
              className="w-full px-2.5 py-1.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-700 focus:bg-white focus:outline-none focus:border-bx-pink"
            >
              <option value="page">This page ({slot.pageSlug})</option>
              <option value="category">
                All in {categoryLabel}
              </option>
              <option value="all">
                All matching slots site-wide
              </option>
            </select>
          </div>
        )}

        {/* Status Feedback Messages */}
        {errorMsg && (
          <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
            {successMsg}
          </div>
        )}
      </div>

      {/* Card Footer Actions */}
      <div
        className={`p-3.5 border-t border-neutral-100 bg-neutral-50/70 rounded-b-2xl flex items-center gap-2 ${
          canDelete ? "justify-between" : "justify-end"
        }`}
      >
        {canDelete && (
          <button
            type="button"
            onClick={handleRemoveMedia}
            disabled={removing || (!hasActiveMedia && !slot.isCustomSlot)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-500 hover:text-red-600 hover:bg-red-50 border border-transparent hover:border-red-200 transition disabled:opacity-30 disabled:pointer-events-none"
          >
            {removing
              ? "Resetting..."
              : slot.isCustomSlot
                ? "Delete Slot"
                : "Remove"}
          </button>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={saving || uploading}
          className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-bx-pink hover:bg-bx-pink/90 text-white shadow-xs transition disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save"}
        </button>
      </div>
    </div>
  );
}

