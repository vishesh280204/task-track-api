export interface ApiErrorPayload {
  message: string;
  code: string;
  details?: unknown;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorPayload;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export type DatabaseStatus = 'disconnected' | 'connected' | 'connecting' | 'disconnecting';

export interface HealthCheckData {
  status: 'ok';
  timestamp: string;
  uptime: number;
  environment: string;
  database: {
    status: DatabaseStatus;
  };
}
