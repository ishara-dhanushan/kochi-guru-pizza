// config/endpoints.ts
// Use the same hostname for browser and API requests. PayHere registers localhost.
export const localFrontendURL = "http://localhost:3005";
export const localBackendURL = "http://localhost:5005";
export const localAPI = `${localBackendURL}/v1`;
export const callbackProxyURL = "http://127.0.0.1:8085";
export const payhereNotifyPath = "/v1/payments/payhere/notify";
