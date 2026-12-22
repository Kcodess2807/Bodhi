import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
# Never reach real services from tests, whatever is in .env (which app.py loads
# without overriding variables that are already set).
os.environ.update(
    DATABASE_URL="postgresql://test.invalid/none", OPENROUTER_API_KEY="", GOOGLE_API_KEY="test",
    SARVAM_API_KEY="", DEEPGRAM_API_KEY="", PROCTORING_ENABLED="false", RATE_LIMIT_ENABLED="false",
    CLERK_FRONTEND_API_URL="", CLERK_SECRET_KEY="", BODHI_ALLOW_ANONYMOUS_AUTH="true",
    REDIS_URL="", BODHI_ADMIN_USER_IDS="", RECONNECT_GRACE_SEC="0.3",
)
