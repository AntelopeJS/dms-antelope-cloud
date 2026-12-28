import {
  Get,
  JSONBody,
  Parameter,
  Post,
  type QueryValue,
} from "@antelopejs/interface-api";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { DefaultLayout } from "@antelopejs/interface-dms/base/layouts";
import {
  DefaultDisplays,
  TableView,
} from "@antelopejs/interface-dms/base/table-view";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import type {
  CustomRowAction,
  FieldNotEqualsRule,
} from "@antelopejs/interface-dms/base/types/row-action";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import { PROJECT_TOPICS } from "../connection/announce";
import { readConnection } from "../connection/current";
import { sharedReads } from "../connection/shared-reads";
import * as actions from "../variables/actions";
import * as content from "../variables/content";
import { type DecidedAnswer, setDecided } from "../variables/decide";
import { decidedDialog } from "../variables/decided-dialog";
import {
  rowRoute,
  type TableAnswer,
  type TableRow,
  VARIABLES_ROUTES,
  type VariablesRoute,
  variablesRoute,
} from "../variables/content";
import * as dialogs from "../variables/dialogs";
import { parseRef } from "../variables/model";
import {
  hardcodedSecrets,
  readProjectConfig,
} from "../variables/project-config";
import {
  readHeldRows,
  readTargets,
  readVariables,
  type VariablesRead,
} from "../variables/read";
import { navigationEntry } from "./navigation";
import { queryText } from "./query";

const shareVariables = sharedReads<VariablesRead>();

function fetchedBanner(route: VariablesRoute) {
  return Banner({
    fetchUrl: variablesRoute(route),
    realtimeTopic: PROJECT_TOPICS,
  });
}

const SET_VALUE: CustomRowAction = {
  id: "set-value",
  label: "Set value",
  icon: "i-ph-pencil-simple",
  isVisible: true,
  showLabel: true,
  isDefault: true,
  target: {
    type: "api",
    url: rowRoute(VARIABLES_ROUTES.value),
    method: "POST",
    successMessage: "Value saved",
  },
  confirm: { from: rowRoute(VARIABLES_ROUTES.valueDialog) },
  rule: {
    field: "state",
    notEquals: "wired",
  } satisfies FieldNotEqualsRule<TableRow>,
};

const REMOVE: CustomRowAction = {
  id: "remove",
  label: "Remove",
  icon: "i-ph-trash",
  color: "error",
  target: {
    type: "api",
    url: rowRoute(VARIABLES_ROUTES.remove),
    method: "POST",
    successMessage: "Variable removed",
  },
  confirm: { from: rowRoute(VARIABLES_ROUTES.removeDialog) },
  rule: {
    field: "state",
    notEquals: "missing",
  } satisfies FieldNotEqualsRule<TableRow>,
};

const text = () => new DefaultDataTypes.StringType();

/**
 * The variables and secrets of each environment of the connected project:
 * those AntelopeJS Cloud wires from a resource, those the owner set, and
 * those a service lacks: the `envOverrides` keys of the app, and the
 * variables a dashboard reads. Secret values are write-only: no answer of
 * the page carries one, but the setup token, in the answer of the action
 * that generates it.
 */
@RegisterPage()
export class VariablesPage extends PageController(
  "variables",
  navigationEntry("variables"),
  DefaultLayout({
    headerActions: [
      {
        id: "add-variable",
        label: "Add variable",
        icon: "i-ph-plus",
        color: "primary",
        target: {
          type: "api",
          url: variablesRoute(VARIABLES_ROUTES.add),
          method: "POST",
          successMessage: "Variable added",
        },
        confirm: {
          from: `${variablesRoute(VARIABLES_ROUTES.addDialog)}?environment={{query.environment}}`,
        },
      },
    ],
  }),
) {
  static status = fetchedBanner(VARIABLES_ROUTES.status);

  static hardcoded = fetchedBanner(VARIABLES_ROUTES.hardcoded);

  static environments = fetchedBanner(VARIABLES_ROUTES.environments);

  static variables = TableView.fromSource({
    fetchUrl: variablesRoute(VARIABLES_ROUTES.list),
    rowIdKey: "ref",
    realtimeTopic: PROJECT_TOPICS,
    capabilities: { search: true, filter: true },
    queryParamFilters: {
      environment: {
        field: "environmentName",
        visible: true,
        label: "Environment",
      },
    },
    searchPlaceholder: "Search variables",
    columns: {
      key: {
        name: "Variable",
        type: text(),
        order: 0,
        display: new DefaultDisplays.TwoLineDisplay({ subField: "location" }),
      },
      value: {
        name: "Value",
        type: text(),
        order: 1,
        display: new DefaultDisplays.TextDisplay({ toneField: "valueTone" }),
      },
      source: {
        name: "Source",
        type: text(),
        order: 2,
        display: new DefaultDisplays.StatusPillDisplay({
          toneField: "sourceTone",
          subField: "sourceDetail",
        }),
      },
      feeds: {
        name: "Feeds",
        type: text(),
        order: 3,
        display: new DefaultDisplays.TwoLineDisplay({
          emptyLabel: "Not in envOverrides",
        }),
      },
    },
    emptyStates: {
      firstRun: {
        title: "No variable yet",
        description:
          "This project's environments hold no variable, and envOverrides names none.",
      },
    },
    rowActions: { custom: [SET_VALUE, REMOVE] },
  });

  declare tenantId: string;

  private async read(): Promise<VariablesRead> {
    return readVariables(await readConnection(this.tenantId));
  }

  private async readBlock(): Promise<VariablesRead> {
    const stored = await readConnection(this.tenantId);
    if (stored?.state !== "connected") return readVariables(stored);
    return shareVariables(stored, () => readVariables(stored));
  }

  @Get(VARIABLES_ROUTES.status)
  async readStatus(): Promise<BannerContent | null> {
    return content.statusBanner(await this.readBlock());
  }

  @Get(VARIABLES_ROUTES.hardcoded)
  async readHardcoded(): Promise<BannerContent | null> {
    return content.hardcodedBanner(hardcodedSecrets(await readProjectConfig()));
  }

  @Get(VARIABLES_ROUTES.environments)
  async readEnvironments(): Promise<BannerContent | null> {
    return content.environmentsBanner(await this.readBlock());
  }

  @Get(VARIABLES_ROUTES.list)
  async list(
    @Parameter("search", "query") search?: QueryValue,
    @Parameter("filter_environmentName", "query") environment?: QueryValue,
  ): Promise<TableAnswer> {
    return content.tableAnswer(await this.readBlock(), {
      search: queryText(search),
      environment: queryText(environment),
    });
  }

  @Get(VARIABLES_ROUTES.addDialog)
  async readAddDialog(
    @Parameter("environment", "query") environment?: QueryValue,
  ): Promise<ConfirmDialogSerialized> {
    const shown = queryText(environment);
    const read = await readTargets(await readConnection(this.tenantId), shown);
    return dialogs.addDialog(read, shown);
  }

  @Post(VARIABLES_ROUTES.add)
  async add(@JSONBody() body: unknown): Promise<object> {
    await actions.addVariable(this.tenantId, actions.parseNewVariable(body));
    return {};
  }

  @Get(VARIABLES_ROUTES.valueDialog)
  async readValueDialog(
    @Parameter("ref") ref: string,
  ): Promise<ConfirmDialogSerialized> {
    return dialogs.valueDialog(await this.read(), parseRef(ref));
  }

  @Post(VARIABLES_ROUTES.value)
  async setValue(
    @Parameter("ref") ref: string,
    @JSONBody() body: unknown,
  ): Promise<object> {
    await actions.setValue(this.tenantId, ref, actions.parseValueBody(body));
    return {};
  }

  @Get(VARIABLES_ROUTES.removeDialog)
  async readRemoveDialog(
    @Parameter("ref") ref: string,
  ): Promise<ConfirmDialogSerialized> {
    const target = parseRef(ref);
    const read =
      target?.kind === "service"
        ? await readHeldRows(
            await readConnection(this.tenantId),
            target.serviceId,
          )
        : await this.read();
    return dialogs.removeDialog(read, target);
  }

  @Post(VARIABLES_ROUTES.remove)
  async remove(@Parameter("ref") ref: string): Promise<object> {
    await actions.removeVariable(this.tenantId, ref);
    return {};
  }

  @Get(VARIABLES_ROUTES.decidedDialog)
  async readDecidedDialog(
    @Parameter("environment", "query") environment?: QueryValue,
  ): Promise<ConfirmDialogSerialized> {
    return decidedDialog(await this.read(), queryText(environment) ?? "");
  }

  /**
   * Sets what AntelopeJS Cloud can decide on an environment. The answer
   * carries the setup token when this run generated it, and no other value.
   */
  @Post(VARIABLES_ROUTES.decided)
  async decide(
    @Parameter("environment", "query") environment?: QueryValue,
  ): Promise<DecidedAnswer> {
    return setDecided(this.tenantId, queryText(environment) ?? "");
  }
}
