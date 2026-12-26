import type { Metadata } from "next";
import { LearningView } from "@/features/studio";

export const metadata: Metadata = {
  title: "Самообучение",
  description: "Правила, предложения по правке промптов и журнал эпизодов ContentFactory",
};

export default function StudioLearningPage() {
  return <LearningView />;
}
