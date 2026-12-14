import { ResultAsync } from "neverthrow";
import { deleteMyData } from "../api/listings";
import { forgetReporterId } from "../api/reporter-id";
import { FORGET_SCENES } from "../messaging";
import { sendTabMessage } from "../io";
import { createLogger } from "../logger";
import { PLATFORM_MATCHES } from "../platforms";

const log = createLogger("delete-data");

const siteTabs = ResultAsync.fromThrowable(() => browser.tabs.query({ url: PLATFORM_MATCHES }));
const clearStorage = ResultAsync.fromThrowable(() => Promise.all([browser.storage.local.clear(), browser.storage.sync.clear()]));

// Each open streaming tab drops its scenes unsaved before the browser's data goes, so nothing is written back. A tab
// without PureStream running doesn't answer, which is fine.
const forgetTabs = () =>
  siteTabs().andThen((tabs) =>
    ResultAsync.fromSafePromise(
      Promise.all(tabs.flatMap((tab) => (tab.id == null ? [] : [sendTabMessage(tab.id, { type: FORGET_SCENES })]))),
    ),
  );

// "Delete my data" (the popup's Settings): the viewer's reports on the server, then everything PureStream keeps in
// the browser (settings, "Just me" scenes, logs, the donation count, the anonymous ID, which the next request makes anew).
export const deleteViewerData = () =>
  deleteMyData(() =>
    forgetTabs()
      .andThen(() => clearStorage())
      .map(() => {
        forgetReporterId();
        log.info("the viewer's data was deleted");
      }),
  );
