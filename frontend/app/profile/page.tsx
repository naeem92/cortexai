import { redirect } from "next/navigation";

// The profile now lives in Settings › Account; old links still work.
export default function ProfilePage() {
  redirect("/settings");
}
