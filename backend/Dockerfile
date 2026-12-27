FROM python:3.12-slim
ENV HF_HOME=/app/hf-cache PYTHONUNBUFFERED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN python -c "from gliner import GLiNER; GLiNER.from_pretrained('onnx-community/gliner_medium-v2.1', load_onnx_model=True, onnx_model_file='onnx/model.onnx')"
ENV HF_HUB_OFFLINE=1 DETECTOR_MODE=gliner LLM_BACKENDS_CONFIG=/app/backends.json
COPY . .
CMD exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}