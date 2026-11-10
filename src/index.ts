import {
  AddFrontendModule,
  RegisterModule,
} from "@antelopejs/interface-dms/page";
import { frontendModule } from "./frontend-module";

export function construct(): void {
  RegisterModule({
    id: "antelope-cloud",
    title: "Antelope Cloud",
    description: "Connect this project to Antelope Cloud and publish it",
    icon: "i-ph-rocket-launch",
  });
}

export async function start(): Promise<void> {
  await AddFrontendModule(frontendModule());
}
