// Классификация RPC-ошибок: transient (повторять) или permanent (не повторять)

export enum RpcErrorType {
  TRANSIENT = 'TRANSIENT',
  PERMANENT = 'PERMANENT',
}

export interface ClassifiedRpcError {
  type: RpcErrorType;
  code: string;
  message: string;
}

// Определение типа RPC-ошибки по её свойствам
export function classifyRpcError(error: unknown): ClassifiedRpcError {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errCode = extractErrorCode(error);

  // Ошибки таймаута
  if (
    errMsg.includes('ETIMEDOUT') ||
    errMsg.includes('ECONNRESET') ||
    errMsg.includes('ECONNREFUSED') ||
    errMsg.includes('ENOTFOUND') ||
    errMsg.includes('timeout') ||
    errMsg.includes('TIMEOUT')
  ) {
    return { type: RpcErrorType.TRANSIENT, code: errCode, message: errMsg };
  }

  // HTTP 429 (rate limit), 502, 503, 504
  if (
    errMsg.includes('429') ||
    errMsg.includes('rate limit') ||
    errMsg.includes('502') ||
    errMsg.includes('503') ||
    errMsg.includes('504') ||
    errMsg.includes('server error')
  ) {
    return { type: RpcErrorType.TRANSIENT, code: errCode, message: errMsg };
  }

  // JSON-RPC ошибки, связанные с лимитами
  if (errMsg.includes('limit exceeded') || errMsg.includes('Too Many Requests')) {
    return { type: RpcErrorType.TRANSIENT, code: errCode, message: errMsg };
  }

  // Ошибки конфигурации
  if (
    errMsg.includes('invalid URL') ||
    errMsg.includes('chainId mismatch') ||
    errMsg.includes('could not detect network')
  ) {
    return { type: RpcErrorType.PERMANENT, code: errCode, message: errMsg };
  }

  // По умолчанию считать transient для устойчивости
  return { type: RpcErrorType.TRANSIENT, code: errCode, message: errMsg };
}

function extractErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    if ('code' in error && typeof (error as { code: unknown }).code === 'string') {
      return (error as { code: string }).code;
    }
    if ('code' in error && typeof (error as { code: unknown }).code === 'number') {
      return String((error as { code: number }).code);
    }
  }
  return 'UNKNOWN';
}
