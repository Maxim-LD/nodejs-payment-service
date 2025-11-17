const createExpressHandler = require('../core/express/create-handler');

/**
 * A simple handler to check the health of the service.
 * @param {import('../core/express/create-handler').RequestComponents} requestComponents
 * @param {import('../core/express/create-handler').HandlerHelpers} helpers
 * @returns {Promise<import('../core/express/create-handler').HandlerResult>}
 */
async function healthCheckHandler(requestComponents, helpers) {
  return {
    status: helpers.http_statuses.OK,
    data: {
      message: 'Service is up and running!',
      timestamp: new Date().toISOString(),
    },
  };
}

module.exports = createExpressHandler({
  path: '/health-check',
  method: 'get',
  handler: healthCheckHandler,
});
