"""Start the web app at http://127.0.0.1:8000.

While it runs, it also saves each day's paper trading calls.
"""

import argparse
import sys
import threading
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.paper import keep_saving  # noqa: E402

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Start the TradeMachine web app.")
    parser.add_argument("--port", type=int, default=8000)
    port = parser.parse_args().port
    threading.Thread(target=keep_saving, daemon=True).start()
    uvicorn.run("src.api:app", host="127.0.0.1", port=port)
