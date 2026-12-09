const mongoose = require('mongoose');

const SubmissionSchema = new mongoose.Schema(
  {
    roomCode: { type: String, required: true, uppercase: true },
    questionIndex: { type: Number, required: true },
    playerId: { type: String, required: true },
    selectedOptionIndex: { type: Number, required: true },
    isCorrect: { type: Boolean, required: true },
    responseTimeMs: { type: Number, required: true },
    pointsEarned: { type: Number, required: true },
    submittedAt: { type: Number, required: true },
  },
  { timestamps: true }
);

// Enforces single-answer idempotency at the database layer as well.
SubmissionSchema.index(
  { roomCode: 1, questionIndex: 1, playerId: 1 },
  { unique: true }
);

module.exports = mongoose.model('Submission', SubmissionSchema);
