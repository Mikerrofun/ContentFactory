import type { Metadata } from "next";
import { PostsView } from "@/features/studio";

export const metadata: Metadata = {
  title: "Посты",
  description: "Недельный выпуск ContentFactory: 7 слотов × 3 варианта поста",
};

export default function StudioPostsPage() {
  return <PostsView />;
}
