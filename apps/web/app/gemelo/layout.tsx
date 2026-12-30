import type { Metadata } from "next";
import SidebarGemelo from "@/components/layout/SidebarGemelo";

export const metadata: Metadata = { title: "Gemelo Galápagos" };

export default function GemeloLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <SidebarGemelo />
      <main className="min-h-screen md:ml-16 min-[1600px]:ml-64">{children}</main>
    </div>
  );
}
