"""Start the web app at http://127.0.0.1:8000."""

import argparse
import sys
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Start the TradeMachine web app.")
    parser.add_argument("--port", type=int, default=8000)
    uvicorn.run("src.api:app", host="127.0.0.1", port=parser.parse_args().port)
