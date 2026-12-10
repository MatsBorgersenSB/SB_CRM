export {
  createNotification,
  markAsRead,
  listNotificationsForUser,
  countUnreadForUser,
  type CreateNotificationInput,
  type NotificationDto,
} from "@/lib/notifications/notification-service";

export { sendWebhookAlert } from "@/lib/notifications/webhook-service";
export type {
  WebhookPlatform,
  WebhookDispatchResult,
} from "@/lib/notifications/webhook-types";
