FROM node:26-trixie-slim
COPY .python-version /tmp/.python-version
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && test "$(python3 -c 'import sys; print("%d.%d" % sys.version_info[:2])')" = "$(cut -d. -f1,2 /tmp/.python-version)" \
    && rm -rf /var/lib/apt/lists/* /tmp/.python-version
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit
COPY .python-version ./
COPY public/ public/
COPY server/ server/
COPY data/questions.json data/solutions.json data/public-statistics.json data/
COPY data/bank/ data/bank/
RUN mkdir /app/state && chown node:node /app/state
USER node
ENV HOST=0.0.0.0 HTTPS=0 PORT=4567 PYEXAM_DATA_DIR=/app/state \
    PYEXAM_SUBMISSIONS_STORE=sqlite PYEXAM_AI_WARMUP=0
EXPOSE 4567
VOLUME /app/state
CMD ["node", "server/index.js"]
