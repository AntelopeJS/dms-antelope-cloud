import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { frontendModule } from "./frontend-module";

export async function construct(): Promise<void> {
  await import("./pages/navigation");
}

export async function start(): Promise<void> {
  await AddFrontendModule(frontendModule());
}
