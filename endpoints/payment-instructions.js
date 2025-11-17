const { throwAppError } = require('@app-core/errors');
const createExpressHandler = require('../core/express/create-handler');
const { executeTransaction } = require('../src/services/PaymentService');

/**
 * Handles the payment instruction request.
 * @param {import('../core/express/create-handler').RequestComponents} requestComponents
 * @param {import('../core/express/create-handler').HandlerHelpers} helpers
 * @returns {Promise<import('../core/express/create-handler').HandlerResult>}
 */
async function paymentInstructionsHandler(requestComponents, helpers) {
  const { accounts, instruction } = requestComponents.body;

  // Basic input validation
  if (!accounts || !Array.isArray(accounts) || typeof instruction !== 'string') {
    throwAppError(
      'Request body must contain an "accounts" array and an "instruction" string.',
      'INVALID_REQUEST_DATA'
    );
  }

  const result = executeTransaction(accounts, instruction);

  // Determine HTTP status based on the result from the service
  const httpStatus =
    result.status === 'failed'
      ? helpers.http_statuses.HTTP_400_BAD_REQUEST
      : helpers.http_statuses.HTTP_200_OK;

  return {
    status: httpStatus,
    data: result,
  };
}

module.exports = createExpressHandler({
  path: '/payment-instructions',
  method: 'post',
  handler: paymentInstructionsHandler,
});
