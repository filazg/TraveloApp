const { getSequelize } = require("../config/database");
const usersModelsFactory  = require("./users.models");
const terminalsModelsFactory  = require("./terminals.models");
const partnersWebUsersModelsFactory = require("./partnersWebUsers.models");
const partnersApiUsersModelsFactory = require("./partnersApiUsers.models");
const terminalRefreshTokensModelsFactory = require("./terminalRefreshTokens.models");
const loginLogsModelsFactory = require("./loginLogs.models");
const deviceConnectionsModelsFactory = require("./deviceConnections.models");
const deviceLoginLogsModelsFactory = require("./deviceLoginLogs.models");
const partnerApiLogsModelsFactory = require("./partnerApiLogs.models");
const terminalLogsModelsFactory = require("./terminalLogs.models");
const appVersionsModelsFactory = require("./appVersions.models");
const webPageApiKeysModelsFactory = require("./webPageApiKeys.models");

let models = null;

function initModels() {
  if (!models) {
    const sequelize = getSequelize();

    models = {
      ...usersModelsFactory(sequelize),
      ...terminalsModelsFactory(sequelize),
      ...partnersWebUsersModelsFactory(sequelize),
      ...partnersApiUsersModelsFactory(sequelize),
      ...terminalRefreshTokensModelsFactory(sequelize),
      ...loginLogsModelsFactory(sequelize),
      ...deviceConnectionsModelsFactory(sequelize),
      ...deviceLoginLogsModelsFactory(sequelize),
      ...partnerApiLogsModelsFactory(sequelize),
      ...terminalLogsModelsFactory(sequelize),
      ...appVersionsModelsFactory(sequelize),
      ...webPageApiKeysModelsFactory(sequelize),
    };
  }

  return models;
}

function getModels() {
  if (!models) {
    throw new Error("Models not initialized. Call initModels() during app startup.");
  }
  return models;
}

async function syncModels(options = {}) {
  const sequelize = getSequelize();

  try {
    await sequelize.sync(options);
    console.log("AUTH SERVICE database synced...");
  } catch (err) {
    console.error("***ERROR*** DB sync failed", err.message);
    throw err;
  }
}

module.exports = {
  initModels,
  syncModels,
  getModels
};
