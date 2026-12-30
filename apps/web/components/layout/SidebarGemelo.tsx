"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, LogOut, Mountain } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/lib/auth-context";

const links = [{ href: "/gemelo", label: "Islas", icon: Mountain }];
const ROLES = { ADMIN: "Administrador", REPORTER: "Reportero", VIEWER: "Visualizador" } as const;

export default function SidebarGemelo() {
  const pathname = usePathname();
  const { user, logout, logoutPending } = useAuth();

  return (
    <aside className="flex w-full flex-col border-b border-slate-200 bg-white md:fixed md:left-0 md:top-0 md:h-screen md:w-64 md:border-b-0 md:border-r">
      <div className="p-4 md:p-6">
        <p className="text-lg font-bold text-slate-900">Gemelo Galápagos</p>
        <p className="mt-1 text-xs text-muted-foreground">Lluvia e inundación en 3D · DGTAR</p>
      </div>
      <Separator className="hidden md:block" />
      <nav className="flex gap-1 px-4 pb-3 md:flex-1 md:flex-col md:overflow-y-auto md:p-4" aria-label="Gemelo Galápagos">
        {links.map(({ href, label, icon: Icono }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              pathname === href ? "bg-teal-50 text-teal-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <Icono className="h-4 w-4" />
            {label}
          </Link>
        ))}
        <Link
          href="/select-app"
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Ver todas las apps
        </Link>
      </nav>
      <div className="hidden border-t border-slate-200 p-4 md:block">
        <div className="flex items-center gap-3 px-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200 text-xs font-medium">
            {user?.name?.[0]?.toUpperCase() || "?"}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user?.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user ? ROLES[user.role] : ""}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-slate-500 hover:text-slate-900"
            onClick={() => logout()}
            disabled={logoutPending}
            aria-busy={logoutPending}
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
