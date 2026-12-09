import { AppError } from '../utils/AppError.js';

export function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const issues = result.error.issues || result.error.errors || [];
      const details = issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      const firstMessage = details[0]?.message || 'Validation failed';
      return next(new AppError(firstMessage, 400, details));
    }
    req[source] = result.data;
    return next();
  };
}
