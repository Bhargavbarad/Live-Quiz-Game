const DEFAULT_QUESTIONS = [
  {
    prompt: 'Which HTTP status code specifically indicates "Too Many Requests" for rate limiting?',
    options: ['403 Forbidden', '429 Too Many Requests', '502 Bad Gateway', '409 Conflict'],
    correctOptionIndex: 1,
    durationMs: 10000,
  },
  {
    prompt: 'Why should answer deadlines in a live quiz be enforced on the server instead of the client?',
    options: [
      'Browsers cannot run countdown timers',
      'Client clocks can drift or be manipulated',
      'WebSockets disconnect after 5 seconds',
      'JavaScript Date.now() only works on Node.js',
    ],
    correctOptionIndex: 1,
    durationMs: 10000,
  },
  {
    prompt: 'Which data structure gives O(1) average-time lookup to check if a player already answered?',
    options: ['Linked List', 'Binary Search Tree', 'Hash Set / Hash Map', 'Min Heap'],
    correctOptionIndex: 2,
    durationMs: 10000,
  },
  {
    prompt: 'Which planet in our solar system rotates on its side at roughly a 98-degree tilt?',
    options: ['Mars', 'Saturn', 'Uranus', 'Neptune'],
    correctOptionIndex: 2,
    durationMs: 10000,
  },
  {
    prompt: 'Which city hosted the first modern Olympic Games in 1896?',
    options: ['Paris', 'London', 'Athens', 'Rome'],
    correctOptionIndex: 2,
    durationMs: 10000,
  },
  {
    prompt: 'Why is a Redis Sorted Set (ZSET) ideal for live game leaderboards?',
    options: [
      'It compresses video streams automatically',
      'It supports O(log N) score updates and rank lookups',
      'It replaces TLS encryption',
      'It eliminates network packet loss',
    ],
    correctOptionIndex: 1,
    durationMs: 10000,
  },
];

module.exports = { DEFAULT_QUESTIONS };
