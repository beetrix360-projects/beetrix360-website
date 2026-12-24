"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Home,
  FileText,
  Menu as MenuIcon,
  Users,
  Search,
  BarChart3,
  Image as ImageIcon,
  MessageSquare,
  Inbox,
  FileDown,
} from "lucide-react";

interface AdminSidebarNavProps {
  userRole: string;
}

const NAV_ITEMS = [
  { href: "/admin", label: "Console Overview", icon: LayoutDashboard, color: "text-bx-blue", exact: true },
  { href: "/admin/homepage", label: "Homepage Editor", icon: Home, color: "text-bx-pink" },
  { href: "/admin/pages", label: "Pages & Parents", icon: FileText, color: "text-bx-green" },
  { href: "/admin/media-placements", label: "Media & SEO Placements", icon: ImageIcon, color: "text-rose-500" },
  { href: "/admin/inquiries", label: "Lead Inquiries", icon: Inbox, color: "text-emerald-600" },
  { href: "/admin/chat-widget", label: "WhatsApp & Chat Widget", icon: MessageSquare, color: "text-emerald-500" },
  { href: "/admin/brochure", label: "E-Brochure & Deck", icon: FileDown, color: "text-rose-500" },
  { href: "/admin/navigation", label: "Menu Arrangement", icon: MenuIcon, color: "text-amber-500" },
  { href: "/admin/users", label: "Users & Roles (RBAC)", icon: Users, color: "text-purple-600", adminOnly: true },
  { href: "/admin/seo", label: "SEO & JSON-LD", icon: Search, color: "text-cyan-600" },
  { href: "/admin/analytics", label: "GA4 & Tag Manager", icon: BarChart3, color: "text-orange-600" },
];

export function AdminSidebarNav({ userRole }: AdminSidebarNavProps) {
  const pathname = usePathname();

  return (
    <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1 text-sm font-medium">
      {NAV_ITEMS.map((item) => {
        if (item.adminOnly && userRole !== "admin") return null;

        const isActive = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors ${
              isActive
                ? "bg-pink-50 text-bx-pink border-pink-200 font-semibold shadow-2xs"
                : "border-transparent text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-bx-pink" : item.color}`} />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
