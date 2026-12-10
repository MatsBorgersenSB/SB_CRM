export type WebhookPlatform = "SLACK" | "TEAMS";

export type WebhookDispatchResult = {
  ok: boolean;
  platform: WebhookPlatform;
  event: string;
  status: number | null;
  detail: string;
};
