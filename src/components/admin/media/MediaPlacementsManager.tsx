"use client";

import React, { useState, useMemo } from "react";
import type {
  MediaPlaceholderSlotView,
  MediaType,
  PageMediaGroup,
} from "@/lib/types";
import { MediaPlacementCard } from "./MediaPlacementCard";

export interface CategorySummary {
  id: string;
  label: string;
  pageCount: number;
  configuredSlots: number;
  totalSlots: number;
}

interface MediaPlacementsManagerProps {
  initialCategories: CategorySummary[];
  initialGroups: PageMediaGroup[];
  userRole?: string;
}

export function MediaPlacementsManager({
  initialCategories,
  initialGroups,
  userRole = "admin",
}: MediaPlacementsManagerProps) {
  // Editors can add and change media placements but must never delete anything.
  const canDelete = ["admin", "moderator"].includes(userRole);

  const [groups, setGroups] = useState<PageMediaGroup[]>(initialGroups);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    initialCategories[0]?.id || "home"
  );
  const [selectedPageSlug, setSelectedPageSlug] = useState<string>(
    initialGroups[0]?.pageSlug || "home"
  );
  const [pageSearch, setPageSearch] = useState<string>("");
  const [slotSearch, setSlotSearch] = useState<string>("");
  const [slotStatusFilter, setSlotStatusFilter] = useState<
    "all" | "configured" | "empty"
  >("all");

  // Modal state for registering a custom placeholderKey on the active page
  const [showAddModal, setShowAddModal] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newDimensions, setNewDimensions] = useState("1200 × 900");
  const [newMediaType, setNewMediaType] = useState<MediaType>("IMAGE");
  const [newAltText, setNewAltText] = useState("");
  const [addingSlot, setAddingSlot] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Database Sync State
  const [syncingDb, setSyncingDb] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  async function handleSyncToDynamoDb() {
    setSyncingDb(true);
    setSyncMessage(null);
    try {
      const res = await fetch("/api/admin/media-placements/sync-dynamodb", {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sync encountered an issue");
      }
      setSyncMessage(data.message || "DynamoDB synchronized successfully!");
      setTimeout(() => setSyncMessage(null), 6000);
    } catch (err: any) {
      setSyncMessage(`Database Notice: ${err?.message || "Could not sync to cloud DB"}`);
      setTimeout(() => setSyncMessage(null), 6000);
    } finally {
      setSyncingDb(false);
    }
  }

  // Recompute category summaries dynamically from current groups state
  const categories = useMemo(() => {
    return initialCategories.map((cat) => {
      const catGroups = groups.filter((g) => g.category === cat.id);
      const configuredSlots = catGroups.reduce(
        (acc, g) => acc + g.placements.filter((p) => p.isConfigured).length,
        0
      );
      const totalSlots = catGroups.reduce(
        (acc, g) => acc + g.placements.length,
        0
      );
      return {
        ...cat,
        pageCount: catGroups.length,
        configuredSlots,
        totalSlots,
      };
    });
  }, [groups, initialCategories]);

  // Filter pages by selected category (or global pageSearch if user types a search query)
  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    return groups.filter((g) => {
      const matchesCat = q ? true : g.category === selectedCategory;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        g.pageTitle.toLowerCase().includes(q) ||
        g.pageSlug.toLowerCase().includes(q) ||
        g.pagePath.toLowerCase().includes(q)
      );
    });
  }, [groups, selectedCategory, pageSearch]);

  const activePageGroup = useMemo(() => {
    return (
      groups.find((g) => g.pageSlug === selectedPageSlug) ||
      filteredPages[0] ||
      groups[0]
    );
  }, [groups, selectedPageSlug, filteredPages]);

  const activeCategoryLabel = useMemo(() => {
    const found = categories.find((c) => c.id === activePageGroup?.category);
    return found?.label || "Category";
  }, [categories, activePageGroup]);

  const visibleSlots = useMemo(() => {
    if (!activePageGroup) return [];
    const q = slotSearch.trim().toLowerCase();
    return activePageGroup.placements.filter((slot) => {
      if (slotStatusFilter === "configured" && !slot.isConfigured) return false;
      if (slotStatusFilter === "empty" && slot.isConfigured) return false;
      if (!q) return true;
      return (
        slot.placeholderKey.toLowerCase().includes(q) ||
        slot.label.toLowerCase().includes(q) ||
        (slot.altText || "").toLowerCase().includes(q)
      );
    });
  }, [activePageGroup, slotSearch, slotStatusFilter]);

  function handleSelectCategory(catId: string) {
    setSelectedCategory(catId);
    setPageSearch("");
    const firstInCat = groups.find((g) => g.category === catId);
    if (firstInCat) {
      setSelectedPageSlug(firstInCat.pageSlug);
    }
  }

  function handleSlotSaved(
    updatedSlot: MediaPlaceholderSlotView,
    applyScope: "page" | "category" | "all",
    _updatedCount: number
  ) {
    setGroups((prev) =>
      prev.map((g) => {
        const shouldUpdate =
          g.pageSlug === updatedSlot.pageSlug ||
          (applyScope === "category" &&
            g.category === activePageGroup?.category &&
            g.placements.some(
              (p) => p.placeholderKey === updatedSlot.placeholderKey
            )) ||
          (applyScope === "all" &&
            g.placements.some(
              (p) => p.placeholderKey === updatedSlot.placeholderKey
            ));

        if (!shouldUpdate) return g;

        const nextPlacements = g.placements.map((p) => {
          if (p.placeholderKey !== updatedSlot.placeholderKey) return p;
          if (g.pageSlug === updatedSlot.pageSlug) return updatedSlot;
          return {
            ...p,
            mediaType: updatedSlot.mediaType,
            sourceType: updatedSlot.sourceType,
            mediaUrl: updatedSlot.mediaUrl,
            altText: updatedSlot.altText || p.defaultAltText || p.altText,
            seoTitle: updatedSlot.seoTitle,
            seoDescription: updatedSlot.seoDescription,
            updatedAt: updatedSlot.updatedAt,
            isConfigured: Boolean(updatedSlot.mediaUrl),
          };
        });

        return {
          ...g,
          placements: nextPlacements,
          configuredCount: nextPlacements.filter((p) => p.isConfigured).length,
          totalCount: nextPlacements.length,
        };
      })
    );
  }

  function handleSlotReset(slotId: string) {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.pageSlug !== activePageGroup?.pageSlug) return g;
        const target = g.placements.find((p) => p.id === slotId);
        if (!target) return g;

        let nextPlacements: MediaPlaceholderSlotView[];
        if (target.isCustomSlot) {
          nextPlacements = g.placements.filter((p) => p.id !== slotId);
        } else {
          nextPlacements = g.placements.map((p) =>
            p.id === slotId
              ? {
                  ...p,
                  mediaUrl: "",
                  isConfigured: false,
                  altText: p.defaultAltText || p.altText,
                }
              : p
          );
        }

        return {
          ...g,
          placements: nextPlacements,
          configuredCount: nextPlacements.filter((p) => p.isConfigured).length,
          totalCount: nextPlacements.length,
        };
      })
    );
  }

  async function handleRegisterCustomSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!activePageGroup) return;
    setAddError(null);

    const cleanKey = newKey.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!cleanKey) {
      setAddError("Please enter a valid placeholderKey (e.g., hero_banner_2).");
      return;
    }

    setAddingSlot(true);
    try {
      const res = await fetch("/api/admin/media-placements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageSlug: activePageGroup.pageSlug,
          placeholderKey: cleanKey,
          label: newLabel.trim() || cleanKey,
          mediaType: newMediaType,
          sourceType: "UPLOAD",
          mediaUrl: "",
          altText:
            newAltText.trim() ||
            `${activePageGroup.pageTitle} — ${newLabel.trim() || cleanKey}`,
          dimensions: newDimensions.trim() || "1200 × 900",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to register placeholder");
      }

      const createdSlot: MediaPlaceholderSlotView = {
        ...data.placement,
        isConfigured: Boolean(data.placement.mediaUrl),
        isCustomSlot: true,
        defaultAltText: data.placement.altText,
      };

      setGroups((prev) =>
        prev.map((g) => {
          if (g.pageSlug !== activePageGroup.pageSlug) return g;
          const exists = g.placements.some(
            (p) => p.placeholderKey === createdSlot.placeholderKey
          );
          const nextPlacements = exists
            ? g.placements.map((p) =>
                p.placeholderKey === createdSlot.placeholderKey
                  ? createdSlot
                  : p
              )
            : [...g.placements, createdSlot];

          return {
            ...g,
            placements: nextPlacements,
            configuredCount: nextPlacements.filter((p) => p.isConfigured).length,
            totalCount: nextPlacements.length,
          };
        })
      );

      setNewKey("");
      setNewLabel("");
      setNewAltText("");
      setShowAddModal(false);
    } catch (err: any) {
      setAddError(err?.message || "Failed to register slot");
    } finally {
      setAddingSlot(false);
    }
  }

  const totalWebsitePages = groups.length;
  const totalWebsiteSlots = groups.reduce((acc, g) => acc + g.totalCount, 0);
  const totalConfiguredSlots = groups.reduce(
    (acc, g) => acc + g.placements.filter((p) => p.isConfigured).length,
    0
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono uppercase tracking-wider bg-pink-50 text-bx-pink border border-pink-200 font-semibold">
              Media &amp; SEO
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
              {totalConfiguredSlots} / {totalWebsiteSlots} Mapped
            </span>
          </div>
          <h1 className="text-2xl font-bold font-heading text-neutral-900 tracking-tight">
            Media &amp; SEO Placements
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            Manage images, videos, and ALT metadata across {totalWebsitePages} pages.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleSyncToDynamoDb}
            disabled={syncingDb}
            className="px-4 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold text-emerald-700 transition flex items-center gap-2 disabled:opacity-50"
            title="Sync seed placements to AWS DynamoDB"
          >
            <span>{syncingDb ? "Syncing..." : "Sync Database"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 rounded-xl bg-neutral-900 hover:bg-bx-pink text-xs font-semibold text-white transition flex items-center gap-1.5 shadow-xs"
          >
            <span className="text-base leading-none">+</span>
            <span>Add Placeholder</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-mono text-emerald-700 flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>{syncMessage}</span>
        </div>
      )}

      {/* Category Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {categories.map((cat) => {
          const isActive = selectedCategory === cat.id && !pageSearch.trim();
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelectCategory(cat.id)}
              className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold border transition flex items-center gap-2 ${
                isActive
                  ? "bg-bx-pink text-white border-bx-pink shadow-xs"
                  : "bg-white text-neutral-600 border-neutral-200 hover:border-neutral-300 hover:text-neutral-900"
              }`}
            >
              <span>{cat.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                  isActive
                    ? "bg-white/25 text-white"
                    : cat.configuredSlots > 0
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-neutral-100 text-neutral-500"
                }`}
              >
                {cat.configuredSlots}/{cat.totalSlots}
              </span>
            </button>
          );
        })}
      </div>

      {/* Page Tabs & Search */}
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-3 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Pages ({filteredPages.length})
          </span>

          <div className="relative w-full md:w-72">
            <input
              type="search"
              value={pageSearch}
              onChange={(e) => setPageSearch(e.target.value)}
              placeholder="Search page title or slug..."
              className="w-full px-3.5 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-bx-pink"
            />
          </div>
        </div>

        {/* Horizontal Scrollable Page Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-0.5">
          {filteredPages.map((pg) => {
            const isSelected = activePageGroup?.pageSlug === pg.pageSlug;
            const configured = pg.placements.filter((p) => p.isConfigured).length;
            return (
              <button
                key={pg.pageSlug}
                type="button"
                onClick={() => setSelectedPageSlug(pg.pageSlug)}
                className={`shrink-0 px-3.5 py-2 rounded-xl text-left border transition flex items-center gap-2.5 ${
                  isSelected
                    ? "bg-pink-50 text-neutral-900 border-pink-300 font-semibold shadow-2xs"
                    : "bg-neutral-50/70 text-neutral-700 border-neutral-200 hover:border-neutral-300 hover:bg-neutral-100"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs truncate max-w-[200px]">
                    {pg.pageTitle}
                  </div>
                  <div
                    className={`text-[10px] font-mono truncate max-w-[200px] ${
                      isSelected ? "text-bx-pink" : "text-neutral-400"
                    }`}
                  >
                    {pg.pagePath}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold ${
                    isSelected
                      ? configured > 0
                        ? "bg-emerald-600 text-white"
                        : "bg-pink-100 text-bx-pink"
                      : configured > 0
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-neutral-200/70 text-neutral-500"
                  }`}
                >
                  {configured}/{pg.placements.length}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Page Bar & Slot Filters */}
      {activePageGroup && (
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold font-heading text-neutral-900">
              {activePageGroup.pageTitle}
            </h2>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-neutral-100 text-neutral-600 border border-neutral-200">
              {activePageGroup.pagePath}
            </span>
            <a
              href={activePageGroup.pagePath}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition"
            >
              <span>View Live</span>
              <span>↗</span>
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl bg-neutral-100 p-1 border border-neutral-200">
              <button
                type="button"
                onClick={() => setSlotStatusFilter("all")}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                  slotStatusFilter === "all"
                    ? "bg-white text-neutral-900 shadow-2xs"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                All ({activePageGroup.placements.length})
              </button>
              <button
                type="button"
                onClick={() => setSlotStatusFilter("configured")}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                  slotStatusFilter === "configured"
                    ? "bg-emerald-600 text-white shadow-2xs"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                Mapped (
                {
                  activePageGroup.placements.filter((p) => p.isConfigured)
                    .length
                }
                )
              </button>
              <button
                type="button"
                onClick={() => setSlotStatusFilter("empty")}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                  slotStatusFilter === "empty"
                    ? "bg-white text-neutral-900 shadow-2xs"
                    : "text-neutral-500 hover:text-neutral-800"
                }`}
              >
                Empty (
                {
                  activePageGroup.placements.filter((p) => !p.isConfigured)
                    .length
                }
                )
              </button>
            </div>

            <input
              type="search"
              value={slotSearch}
              onChange={(e) => setSlotSearch(e.target.value)}
              placeholder="Filter slots..."
              className="px-3 py-1.5 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:border-bx-pink w-44"
            />
          </div>
        </div>
      )}

      {/* Placeholder Cards Grid */}
      {visibleSlots.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {visibleSlots.map((slot) => (
            <MediaPlacementCard
              key={slot.id}
              slot={slot}
              categoryLabel={activeCategoryLabel}
              canDelete={canDelete}
              onSaved={handleSlotSaved}
              onReset={handleSlotReset}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-neutral-200 bg-white p-12 text-center shadow-xs">
          <p className="text-sm text-neutral-500">
            No placeholders match this filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSlotStatusFilter("all");
              setSlotSearch("");
            }}
            className="mt-3 px-4 py-2 rounded-lg bg-neutral-100 text-xs font-medium text-neutral-700 hover:bg-neutral-200 transition"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Modal: Register New Custom Placeholder Key */}
      {showAddModal && activePageGroup && (
        <div className="fixed inset-0 z-50 bg-neutral-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <div>
                <h3 className="text-base font-bold font-heading text-neutral-900">
                  Add Custom Placeholder
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {activePageGroup.pageTitle} (
                  <code className="text-bx-pink">{activePageGroup.pageSlug}</code>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-neutral-400 hover:text-neutral-700 text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRegisterCustomSlot} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Placeholder Key <span className="text-bx-pink">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="e.g. hero_banner, feature_card_1"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs font-mono text-neutral-900 focus:bg-white focus:outline-none focus:border-bx-pink"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Label <span className="text-bx-pink">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Hero Section Banner"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 focus:bg-white focus:outline-none focus:border-bx-pink"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">
                    Media Type
                  </label>
                  <select
                    value={newMediaType}
                    onChange={(e) => setNewMediaType(e.target.value as MediaType)}
                    className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 focus:bg-white focus:outline-none focus:border-bx-pink"
                  >
                    <option value="IMAGE">IMAGE</option>
                    <option value="VIDEO">VIDEO</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">
                    Dimensions
                  </label>
                  <input
                    type="text"
                    value={newDimensions}
                    onChange={(e) => setNewDimensions(e.target.value)}
                    placeholder="1200 × 900"
                    className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs font-mono text-neutral-900 focus:bg-white focus:outline-none focus:border-bx-pink"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Default ALT Text
                </label>
                <input
                  type="text"
                  value={newAltText}
                  onChange={(e) => setNewAltText(e.target.value)}
                  placeholder="Short description of the media"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-900 focus:bg-white focus:outline-none focus:border-bx-pink"
                />
              </div>

              {addError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {addError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingSlot}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-bx-pink text-white hover:bg-bx-pink/90 transition disabled:opacity-50"
                >
                  {addingSlot ? "Adding..." : "Add Placeholder"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

