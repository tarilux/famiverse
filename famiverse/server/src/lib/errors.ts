/** Erreur métier : un code stable (traduit par l'interface) et un statut HTTP. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export const badRequest = (code: string, details?: Record<string, unknown>) => new AppError(400, code, details);
export const unauthorized = () => new AppError(401, 'auth.required');
export const forbidden = () => new AppError(403, 'auth.forbidden');
export const notFound = (code = 'not_found') => new AppError(404, code);
export const conflict = (code: string) => new AppError(409, code);
