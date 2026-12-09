const mongoose = require('mongoose');

let mongoConnected = false;

/**
 * Connects to MongoDB if a URI is provided.
 * Gracefully falls back to in-memory storage when MongoDB is unavailable
 * so local demos and tests run reliably without external infrastructure.
 */
async function connectDB(uri) {
  if (!uri) {
    console.log('[DB] MONGO_URI not set — running with in-memory store.');
    mongoConnected = false;
    return false;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 2500,
    });
    mongoConnected = true;
    console.log('[DB] Connected to MongoDB:', mongoose.connection.name);
    return true;
  } catch (err) {
    mongoConnected = false;
    console.warn(`[DB] MongoDB unavailable (${err.message}). Falling back to in-memory store.`);
    return false;
  }
}

function isMongoConnected() {
  return mongoConnected && mongoose.connection.readyState === 1;
}

module.exports = {
  connectDB,
  isMongoConnected,
};
