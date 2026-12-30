"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Leaf, Shield, LogOut, Map, Users, Siren, Target, Home, LifeBuoy, CloudRain, ClipboardCheck, LineChart, Mountain } from "lucide-react";
import { IconoLluvia } from "@/components/protocolo-limpieza/IconoLluvia";
import { useAuth } from "@/lib/auth-context";
import { APP_HOME } from "@/lib/app-homes";

const SUBSYSTEM_APPS = [
  {
    key: "pma",
    label: "Plan de Manejo Ambiental",
    description: "Gestión de planes, evidencias y reportes ambientales.",
    href: APP_HOME.pma,
    icon: Leaf,
    color: "text-green-600",
    border: "border-green-200 hover:border-green-400",
    bg: "hover:bg-green-50",
  },
  {
    key: "rgdp",
    label: "Registro Generador de Desechos Peligrosos",
    description: "Planes, generación de residuos peligrosos y evidencias de los generadores.",
    href: APP_HOME.rgdp,
    icon: Shield,
    color: "text-blue-600",
    border: "border-blue-200 hover:border-blue-400",
    bg: "hover:bg-blue-50",
  },
  {
    key: "geo",
    label: "Geoportal Ambiental",
    description: "Exploración de mapas interactivos y datos geoespaciales.",
    href: APP_HOME.geo,
    icon: Map,
    color: "text-teal-600",
    border: "border-teal-200 hover:border-teal-400",
    bg: "hover:bg-teal-50",
  },
  {
    key: "previene",
    label: "Galápagos Previene",
    description: "Reportes ciudadanos de emergencias y eventos naturales.",
    href: APP_HOME.previene,
    icon: Siren,
    color: "text-emerald-600",
    border: "border-emerald-200 hover:border-emerald-400",
    bg: "hover:bg-emerald-50",
  },
  {
    key: "pg2030",
    label: "PG2030",
    description: "Seguimiento al Plan Galápagos 2030.",
    href: APP_HOME.pg2030,
    icon: Target,
    color: "text-indigo-600",
    border: "border-indigo-200 hover:border-indigo-400",
    bg: "hover:bg-indigo-50",
  },
  {
    key: "plan_familiar",
    label: "Plan Familiar de Emergencia",
    description: "Consulta los planes registrados por las familias de Galápagos.",
    href: APP_HOME.plan_familiar,
    icon: Home,
    color: "text-cyan-700",
    border: "border-cyan-200 hover:border-cyan-400",
    bg: "hover:bg-cyan-50",
  },
  {
    key: "riesgos",
    label: "Gestión de Riesgos",
    description: "Recursos institucionales y delegados para el COE Provincial y el Comité Territorial.",
    href: APP_HOME.riesgos,
    icon: LifeBuoy,
    color: "text-orange-600",
    border: "border-orange-200 hover:border-orange-400",
    bg: "hover:bg-orange-50",
  },
  {
    key: "protocolo_limpieza",
    label: "Gestión de residuos",
    description: "Santa Cruz: ENOS 2026-2027. Trazabilidad de residuos y desechos de Santa Cruz a Guayaquil.",
    href: APP_HOME.protocolo_limpieza,
    icon: IconoLluvia,
    color: "text-amber-700",
    border: "border-amber-200 hover:border-amber-400",
    bg: "hover:bg-amber-50",
  },
  {
    key: "simat",
    label: "Monitoreo Hidrometeorológico",
    description: "Lluvia, nivel del mar y alerta temprana de Galápagos (SIMAT-GAL).",
    href: APP_HOME.simat,
    icon: CloudRain,
    color: "text-teal-700",
    border: "border-teal-200 hover:border-teal-400",
    bg: "hover:bg-teal-50",
  },
  {
    key: "coe_reporte",
    label: "Reporte territorial COE",
    description: "Programación (08h00) y resultados (19h00) de las actividades territoriales del COE Provincial.",
    href: APP_HOME.coe_reporte,
    icon: ClipboardCheck,
    color: "text-cyan-800",
    border: "border-cyan-200 hover:border-cyan-400",
    bg: "hover:bg-cyan-50",
  },
  {
    key: "observatorio",
    label: "Observatorio Territorial",
    description: "Indicadores de Galápagos por temática, cantón y parroquia, con sus fuentes y su calidad.",
    href: APP_HOME.observatorio,
    icon: LineChart,
    color: "text-indigo-700",
    border: "border-indigo-200 hover:border-indigo-400",
    bg: "hover:bg-indigo-50",
  },
  {
    key: "gemelo",
    label: "Gemelo Galápagos",
    description: "Lluvia, escorrentía e inundación de las islas en 3D. Estimación sin calibrar.",
    href: APP_HOME.gemelo,
    icon: Mountain,
    color: "text-emerald-700",
    border: "border-emerald-200 hover:border-emerald-400",
    bg: "hover:bg-emerald-50",
  },
] as const;

const ADMIN_ENTRY = {
  key: "admin",
  label: "Administración",
  description: "Gestión de usuarios y accesos a los subsistemas.",
  href: "/admin/users",
  icon: Users,
  color: "text-slate-700",
  border: "border-slate-200 hover:border-slate-400",
  bg: "hover:bg-slate-50",
};

export default function SelectAppPage() {
  const { user, status, logout, logoutPending } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
    }
  }, [status, router]);

  useEffect(() => {
    if (status !== "authenticated" || !user) return;
    const assignedApps = new Set(user.apps);
    const subsystemEntries = user.role === "ADMIN"
      ? [...SUBSYSTEM_APPS]
      : SUBSYSTEM_APPS.filter((app) => assignedApps.has(app.key));
    const entries = user.role === "ADMIN"
      ? [...subsystemEntries, ADMIN_ENTRY]
      : subsystemEntries;
    if (entries.length === 1) router.replace(entries[0].href);
  }, [router, status, user]);

  if (status === "loading" || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-sm text-muted-foreground">Cargando...</p>
      </div>
    );
  }

  const userApps = new Set(user.apps);
  // Admins have implicit access to every subsystem; everyone else sees only their assigned apps.
  const availableApps = user.role === "ADMIN"
    ? [...SUBSYSTEM_APPS]
    : SUBSYSTEM_APPS.filter((a) => userApps.has(a.key));
  const allEntries = user.role === "ADMIN"
    ? [...availableApps, ADMIN_ENTRY]
    : availableApps;

  if (allEntries.length === 1) {
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 gap-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-slate-900">
          Bienvenido, {user.name?.split(" ")[0]}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Selecciona la aplicación a la que deseas acceder.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 w-full max-w-5xl">
        {allEntries.map((app) => {
          const Icon = app.icon;
          return (
            <Card
              key={app.key}
              className={`flex-1 cursor-pointer border-2 transition-all ${app.border} ${app.bg}`}
              onClick={() => router.push(app.href)}
            >
              <CardContent className="flex flex-col items-center text-center gap-3 py-8 px-6">
                <div className={`p-3 rounded-full bg-white shadow-sm border ${app.border}`}>
                  <Icon className={`w-7 h-7 ${app.color}`} />
                </div>
                <div>
                  <h2 className="font-semibold text-slate-800 text-base">{app.label}</h2>
                  <p className="text-xs text-muted-foreground mt-1">{app.description}</p>
                </div>
                <Button className="w-full mt-1" size="sm">
                  Ingresar
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {allEntries.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No tienes acceso a ninguna aplicación. Contacta a tu administrador.
        </p>
      )}

      <button
        onClick={() => logout()}
        disabled={logoutPending}
        aria-busy={logoutPending}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-slate-700 transition-colors"
      >
        <LogOut className="w-3.5 h-3.5" />
        Cerrar sesión
      </button>
    </div>
  );
}
