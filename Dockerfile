FROM node:24-alpine

WORKDIR /app

# Install build tools only if needed for native modules, then clean up
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci --omit=dev && apk del python3 make g++

COPY . .

RUN mkdir -p /app/data /app/uploads

EXPOSE 3000
CMD ["node", "src/server.js"]
