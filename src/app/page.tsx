import { redirect } from "next/navigation";

// Корень «/» обрабатывается в src/proxy.ts (сессия + cf_mode).
// Здесь — только безопасный запасной вариант, если proxy не сработал.
export default function Home() {
  redirect("/login");
}
