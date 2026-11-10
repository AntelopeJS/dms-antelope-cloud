import { Get } from "@antelopejs/interface-api";
import {
  KeyValueList,
  type KeyValueListItem,
} from "@antelopejs/interface-dms/base/key-value-list";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { connectionItems, probeCloud } from "../cloud-status";
import { cloudSettings } from "../config";
import { modulePageSlug, navigationEntry } from "./navigation";

const STATUS_ROUTE = "/api-status";
const STATUS_ROWS = 3;

/** How this project reaches Antelope Cloud: the API it talks to and whether it answers. */
@RegisterPage()
export class ConnectionPage extends PageController(
  "connection",
  navigationEntry("connection"),
) {
  static status = KeyValueList({
    title: "Antelope Cloud API",
    fetchUrl: pageRoutePath(modulePageSlug("connection"), STATUS_ROUTE),
    skeletonCount: STATUS_ROWS,
  });

  @Get(STATUS_ROUTE)
  async apiStatus(): Promise<{ items: KeyValueListItem[] }> {
    const { apiUrl } = cloudSettings();
    return { items: connectionItems(apiUrl, await probeCloud(apiUrl)) };
  }
}
