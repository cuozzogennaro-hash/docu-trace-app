import PageHeader from "@/components/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import CompanyTab from "@/components/settings/CompanyTab";
import OperatorsTab from "@/components/settings/OperatorsTab";
import AssetsTab from "@/components/settings/AssetsTab";
import IngredientsTab from "@/components/settings/IngredientsTab";
import LabelEditorTab from "@/components/settings/LabelEditorTab";
import DepartmentsTab from "@/components/settings/DepartmentsTab";
import RecurringTab from "@/components/settings/RecurringTab";
import LabelRulesTab from "@/components/settings/LabelRulesTab";
import AllergensTab from "@/components/settings/AllergensTab";
import ActivityProfileTab from "@/components/settings/ActivityProfileTab";
import StoresTab from "@/components/settings/StoresTab";
import ClosuresTab from "@/components/settings/ClosuresTab";
import { useAuth } from "@/hooks/useAuth";
import { useOperatorSession } from "@/hooks/useOperatorSession";
import { Building2, Users, Wrench, Leaf, FlaskConical, Tag, Building, Repeat, BookOpen, AlertTriangle, Briefcase, Store, CalendarOff } from "lucide-react";

export default function Settings() {
  const [sp, setSp] = useSearchParams();
  const { t } = useTranslation();
  // Giorni di chiusura: solo titolare, senza operatore attivo
  const { session } = useAuth();
  const { operator } = useOperatorSession();
  const isOwner = !!session && !operator;
  const tabMap: Record<string, string> = {
    azienda: "company", profilo: "profile", punti_vendita: "stores", chiusure: "closures", reparti: "departments", operatori: "operators", attrezzature: "assets",
    aromi: "aromi", additivi: "additivi", allergeni: "allergeni", ricorrenti: "recurring",
    etichette: "etichette", logiche: "logiche",
  };
  const tabParam = sp.get("tab");
  const initial = (tabParam && tabMap[tabParam]) || tabParam || "company";
  return (
    <>
      <PageHeader title="Impostazioni" subtitle="Anagrafica azienda, operatori e attrezzature" />
      <Tabs defaultValue={initial} className="w-full" onValueChange={(v) => { sp.set("tab", v); setSp(sp, { replace: true }); }}>
        <TabsList className="flex flex-wrap h-auto gap-1 w-full max-w-4xl mb-6">
          <TabsTrigger value="company" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Building2 size={14} className="hidden sm:inline" /> {t("Azienda")}</TabsTrigger>
          <TabsTrigger value="profile" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Briefcase size={14} className="hidden sm:inline" /> {t("Profilo")}</TabsTrigger>
          <TabsTrigger value="stores" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Store size={14} className="hidden sm:inline" /> {t("Punti Vendita")}</TabsTrigger>
          {isOwner && <TabsTrigger value="closures" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><CalendarOff size={14} className="hidden sm:inline" /> {t("Chiusure")}</TabsTrigger>}
          <TabsTrigger value="departments" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Building size={14} className="hidden sm:inline" /> {t("Reparti")}</TabsTrigger>
          <TabsTrigger value="operators" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Users size={14} className="hidden sm:inline" /> {t("Operatori")}</TabsTrigger>
          <TabsTrigger value="assets" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Wrench size={14} className="hidden sm:inline" /> {t("Attrezz.")}</TabsTrigger>
          <TabsTrigger value="aromi" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Leaf size={14} className="hidden sm:inline" /> {t("Aromi")}</TabsTrigger>
          <TabsTrigger value="additivi" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><FlaskConical size={14} className="hidden sm:inline" /> {t("Additivi")}</TabsTrigger>
          <TabsTrigger value="allergeni" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><AlertTriangle size={14} className="hidden sm:inline" /> {t("Allergeni")}</TabsTrigger>
          <TabsTrigger value="recurring" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Repeat size={14} className="hidden sm:inline" /> {t("Ricorrenti")}</TabsTrigger>
          <TabsTrigger value="etichette" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><Tag size={14} className="hidden sm:inline" /> {t("Etichette")}</TabsTrigger>
          <TabsTrigger value="logiche" className="gap-1.5 text-xs sm:text-sm flex-1 min-w-[calc(33%-4px)] sm:min-w-0"><BookOpen size={14} className="hidden sm:inline" /> {t("Logiche")}</TabsTrigger>
        </TabsList>
        <TabsContent value="company"><CompanyTab /></TabsContent>
        <TabsContent value="profile"><ActivityProfileTab /></TabsContent>
        <TabsContent value="stores"><StoresTab /></TabsContent>
        <TabsContent value="closures"><ClosuresTab /></TabsContent>
        <TabsContent value="departments"><DepartmentsTab /></TabsContent>
        <TabsContent value="operators"><OperatorsTab /></TabsContent>
        <TabsContent value="assets"><AssetsTab /></TabsContent>
        <TabsContent value="aromi"><IngredientsTab category="aroma" title="Aromi" subtitle="Gestisci gli aromi utilizzati nelle produzioni" /></TabsContent>
        <TabsContent value="additivi"><IngredientsTab category="additivo_allergene" title="Additivi" subtitle="Gestisci gli additivi utilizzati nelle produzioni (sigle E…)" /></TabsContent>
        <TabsContent value="allergeni"><AllergensTab /></TabsContent>
        <TabsContent value="recurring"><RecurringTab /></TabsContent>
        <TabsContent value="etichette"><LabelEditorTab /></TabsContent>
        <TabsContent value="logiche"><LabelRulesTab /></TabsContent>
      </Tabs>
    </>
  );
}