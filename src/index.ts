import {
  AddFrontendModule,
  RegisterModule,
} from "@antelopejs/interface-dms/page";
import { frontendModule } from "./frontend-module";

export function construct(): void {
  RegisterModule({
    id: "example",
    title: "Example",
    description: "Your first DMS module",
    icon: "i-ph-cube",
  });
}

export async function start(): Promise<void> {
  await AddFrontendModule(frontendModule());
}
