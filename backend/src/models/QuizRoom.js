const mongoose = require('mongoose');

const QuestionSchema = new mongoose.Schema(
  {
    prompt: { type: String, required: true, trim: true },
    options: {
      type: [String],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 2 && arr.length <= 6,
        message: 'A question must have between 2 and 6 options.',
      },
    },
    correctOptionIndex: { type: Number, required: true, min: 0 },
    durationMs: { type: Number, default: 10000, min: 3000, max: 60000 },
  },
  { _id: false }
);

const PlayerSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    sessionToken: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 24 },
    score: { type: Number, default: 0 },
    correctCount: { type: Number, default: 0 },
    streak: { type: Number, default: 0 },
    totalResponseTimeMs: { type: Number, default: 0 },
    lastPointsEarned: { type: Number, default: 0 },
    connected: { type: Boolean, default: true },
    joinedAt: { type: Number, default: () => Date.now() },
    lastSeenAt: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const QuizRoomSchema = new mongoose.Schema(
  {
    roomCode: { type: String, required: true, unique: true, index: true, uppercase: true },
    title: { type: String, required: true, trim: true, default: '9 PM Live Quiz Show' },
    hostToken: { type: String, required: true },
    status: {
      type: String,
      enum: ['LOBBY', 'QUESTION_ACTIVE', 'QUESTION_RESULTS', 'FINISHED'],
      default: 'LOBBY',
    },
    currentQuestionIndex: { type: Number, default: -1 },
    questionStartedAt: { type: Number, default: null },
    questionEndsAt: { type: Number, default: null },
    questions: { type: [QuestionSchema], default: [] },
    players: { type: [PlayerSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model('QuizRoom', QuizRoomSchema);
