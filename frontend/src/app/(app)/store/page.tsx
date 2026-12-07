import { redirect } from "next/navigation";

export default function StoreHubRedirectPage() {
  redirect("/store/recipes");
}
