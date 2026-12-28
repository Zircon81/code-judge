# 模型和许可

下载脚本按 [清单](models.json) 核验每个分片及完整模型的 SHA-256。分片恢复后与原文件字节一致。模型各自沿用提供方的许可。

| 名称 | 来源 | 许可 |
| --- | --- | --- |
| qwen | [Unsloth Qwen3.5-9B Q4_K_M](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF) | [Apache 2.0](Apache-2.0.txt) |
| deepseek | [Bartowski DeepSeek-Coder-V2-Lite-Instruct Q4_K_M](https://huggingface.co/bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF) | [DeepSeek License](DeepSeek-LICENSE.txt) |
| embedding | [Qwen3-Embedding-0.6B ONNX](https://huggingface.co/onnx-community/Qwen3-Embedding-0.6B-ONNX) | [Apache 2.0](Apache-2.0.txt) |
| reranker | [BGE reranker v2 m3 ONNX](https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX) | [Apache 2.0](Apache-2.0.txt) |
| whisper | [Mobius Labs Faster Whisper Large v3 Turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) | [MIT](Whisper-LICENSE.txt) |
| minilm | [Multilingual MiniLM L12 v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) | [Apache 2.0](Apache-2.0.txt) |
| jina | [Jina Embeddings v2 Base Code](https://huggingface.co/jinaai/jina-embeddings-v2-base-code) | [Apache 2.0](Apache-2.0.txt) |

DeepSeek 模型及其衍生版本受 [DeepSeek License](DeepSeek-LICENSE.txt) 第 5 条和附件 A 的使用限制约束。再分发时须提供许可副本并保留相关声明。

安装时会从 [Piper Voices](https://huggingface.co/rhasspy/piper-voices/tree/main/zh/zh_CN/huayan/medium) 获取中文语音文件。其[模型卡](Huayan-MODEL_CARD.txt)标明训练数据集许可未知。RapidOCR 模型由 Python 包提供，llama.cpp 从上游发行版获取。
