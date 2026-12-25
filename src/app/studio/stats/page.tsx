import type { Metadata } from "next";
import { StatsView } from "@/features/studio";

export const metadata: Metadata = {
  title: "Статистика",
  description: "Статистика конвейера ContentFactory: расходы, скорость, надёжность и качество",
};

export default function StudioStatsPage() {
  return <StatsView />;
}
