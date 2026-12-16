import { whenOfficeReady } from "@/lib/outlook-office";

export const SMARTCRM_OUTLOOK_CATEGORY = "SmartCRM";

const SMARTCRM_NOTIFICATION_KEY = "smartcrm-import-status";

type OutlookItemNotificationMessages = {
  replaceAsync?: (
    key: string,
    message: {
      type: string;
      message: string;
      icon?: string;
      persistent?: boolean;
    },
    callback?: () => void,
  ) => void;
};

/**
 * Show a native Outlook notification banner at the top of the open email/draft
 * confirming the Outlook -> SmartCRM import completed.
 */
export async function showOutlookImportCompletedBanner(
  message = "Import completed (Outlook → SmartCRM)",
): Promise<void> {
  const office = await whenOfficeReady(4_000);
  const item = office?.context?.mailbox?.item as
    | (Office.MailboxItem & { notificationMessages?: OutlookItemNotificationMessages })
    | undefined;
  const notifications = item?.notificationMessages;
  if (!notifications?.replaceAsync) return;

  await new Promise<void>((resolve) => {
    try {
      notifications.replaceAsync!(
        SMARTCRM_NOTIFICATION_KEY,
        {
          type: "informationalMessage",
          message: message.slice(0, 150),
          icon: "Icon.16x16",
          persistent: false,
        },
        () => resolve(),
      );
    } catch {
      resolve();
    }
  });
}

/**
 * Put the SmartCRM category on the mail that is open, so the inbox shows it is connected.
 * Best-effort: a missing Office host must not block the save.
 */
export async function showSmartCrmCategoryOnOpenMail(): Promise<void> {
  const office = await whenOfficeReady(4_000);
  const mailbox = office?.context?.mailbox;
  const item = mailbox?.item;
  if (!mailbox || !item?.categories?.addAsync) return;

  await ensureSmartCrmMasterCategory(mailbox);
  await new Promise<void>((resolve) => {
    item.categories?.addAsync([SMARTCRM_OUTLOOK_CATEGORY], () => resolve());
  });
}

function ensureSmartCrmMasterCategory(mailbox: Office.Mailbox): Promise<void> {
  const master = mailbox.masterCategories;
  if (!master?.getAsync || !master.addAsync) return Promise.resolve();

  return new Promise((resolve) => {
    master.getAsync((result) => {
      const existing = Array.isArray(result.value) ? result.value : [];
      const already = (existing ?? []).some(
        (category) => category.displayName?.trim().toLowerCase() === SMARTCRM_OUTLOOK_CATEGORY.toLowerCase(),
      );
      if (already) {
        resolve();
        return;
      }
      master.addAsync(
        [{ displayName: SMARTCRM_OUTLOOK_CATEGORY, color: "Preset1" }],
        () => resolve(),
      );
    });
  });
}

const OFFICE_DIALOG_CLOSED = 12006;
const OFFICE_DIALOG_IGNORED = 12009;

/** Interactive Microsoft consent. The task pane cannot grant this by itself. */
export async function openMicrosoftConsentDialog(): Promise<void> {
  const office = await whenOfficeReady(4_000);
  const url = `${window.location.origin}/api/auth/m365/login?prompt=consent`;
  const displayDialog = office?.context?.ui?.displayDialogAsync;
  if (typeof displayDialog !== "function") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    displayDialog(
      url,
      { height: 70, width: 40, displayInIframe: false, promptBeforeOpen: false },
      (asyncResult) => {
        if (
          asyncResult.status === "failed" ||
          asyncResult.status === Office?.AsyncResultStatus?.Failed
        ) {
          window.open(url, "_blank", "noopener,noreferrer");
          finish();
          return;
        }
        const dialog = asyncResult.value as {
          addEventHandler?: (
            eventType: unknown,
            handler: (arg: { error?: number }) => void,
          ) => void;
          close?: () => void;
        } | null;
        if (!dialog?.addEventHandler) {
          finish();
          return;
        }
        dialog.addEventHandler(Office.EventType.DialogEventReceived, (arg) => {
          const code = typeof arg?.error === "number" ? arg.error : null;
          if (code !== OFFICE_DIALOG_CLOSED && code !== OFFICE_DIALOG_IGNORED) return;
          try {
            dialog.close?.();
          } catch {
            /* already closed */
          }
          finish();
        });
      },
    );
  });
}
