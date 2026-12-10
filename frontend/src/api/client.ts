const BASE_URL = "/api/v1";

interface FastApiValidationItem {
  msg?: string;
}

const extractErrorDetail = (body: unknown, fallback: string): string => {
  if (!body || typeof body !== "object") return fallback;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (item && typeof item === "object" ? (item as FastApiValidationItem).msg : undefined))
      .filter((msg): msg is string => typeof msg === "string" && msg.length > 0);
    if (messages.length > 0) return messages.join("; ");
  }
  return fallback;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
  ) {
    super(detail);
    this.name = "ApiError";
  }
}

export const formatErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof ApiError) {
    return error.detail ? `${error.detail} (HTTP ${String(error.status)})` : `${fallback} (HTTP ${String(error.status)})`;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
};

export const apiFetch = async <T>(
  path: string,
  options?: RequestInit,
): Promise<T> => {
  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    throw new ApiError(response.status, extractErrorDetail(body, response.statusText));
  }

  return response.json() as Promise<T>;
};
