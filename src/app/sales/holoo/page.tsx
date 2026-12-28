import { redirect } from "next/navigation";
import AppShell from "@/components/app-shell";
import { getTeamContext } from "@/lib/team";
import Lookup from "./lookup";

export default async function Holoo() {
  const team = await getTeamContext();
  if (!team) redirect("/login");
  if (team.role === "packer") redirect("/workshop");
  return (
    <AppShell
      active="seller-desk"
      title="استعلام خرید از هلو"
      subtitle="سه فاکتور آخر مشتری در اطلاعات همگام‌شدهٔ امیدمد"
    >
      <Lookup />
    </AppShell>
  );
}
