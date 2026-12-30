"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, LogOut, Mountain } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/lib/auth-context";

const links = [{ href: "/gemelo", label: "Visor 3D", icon: Mountain }];
const ROLES = { ADMIN: "Administrador", REPORTER: "Reportero", VIEWER: "Visualizador" } as const;

// Entre 768 y 1599 px solo van los íconos: el visor necesita unos 1.280 px de
// ancho para que sus botones no tapen el nombre de la isla.
const TEXTO = "md:sr-only min-[1600px]:not-sr-only";

export default function SidebarGemelo() {
  const pathname = usePathname();
  const { user, logout, logoutPending } = useAuth();

  return (
    <aside className="flex w-full flex-col border-b border-slate-200 bg-white md:fixed md:left-0 md:top-0 md:h-screen md:w-16 md:border-b-0 min-[1600px]:w-64 md:border-r">
      <div className="p-4 md:hidden min-[1600px]:block min-[1600px]:p-6">
        <p className="text-lg font-bold text-slate-900">Gemelo Galápagos</p>
        <p className="mt-1 text-xs text-muted-foreground">Lluvia e inundación en 3D · DGTAR</p>
      </div>
      <Separator className="hidden min-[1600px]:block" />
      <nav className="flex gap-1 px-4 pb-3 md:flex-1 md:flex-col md:overflow-y-auto md:p-2 min-[1600px]:p-4" aria-label="Gemelo Galápagos">
        {links.map(({ href, label, icon: Icono }) => (
          <Link
            key={href}
            href={href}
            title={label}
            aria-current={pathname === href ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 md:justify-center min-[1600px]:justify-start text-sm font-medium transition-colors ${
              pathname === href ? "bg-teal-50 text-teal-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <Icono className="h-4 w-4 shrink-0" />
            <span className={TEXTO}>{label}</span>
          </Link>
        ))}
        <Link
          href="/select-app"
          title="Ver todas las apps"
          className="flex items-center gap-3 rounded-lg px-3 py-2 md:justify-center min-[1600px]:justify-start text-sm font-medium text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <span className={TEXTO}>Ver todas las apps</span>
        </Link>
      </nav>
      <div className="hidden border-t border-slate-200 p-4 md:block md:px-2 min-[1600px]:p-4">
        <div className="flex items-center justify-center gap-3 min-[1600px]:px-3">
          <div className="hidden h-8 w-8 items-center justify-center rounded-full min-[1600px]:flex bg-slate-200 text-xs font-medium">
            {user?.name?.[0]?.toUpperCase() || "?"}
          </div>
          <div className="hidden min-w-0 flex-1 min-[1600px]:block">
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
            <LogOut className="h-4 w-4 shrink-0" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
