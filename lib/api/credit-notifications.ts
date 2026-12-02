import { DATA_MODE } from "./mode";
import { demoCreditNotifications, type CreditNotificationsApi } from "./credit-notifications.demo";
import { httpCreditNotifications } from "./credit-notifications.http";

export const creditNotificationsApi: CreditNotificationsApi = DATA_MODE === "api" ? httpCreditNotifications : demoCreditNotifications;
