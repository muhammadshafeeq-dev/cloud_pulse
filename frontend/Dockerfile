# CloudPulse web image. One Dockerfile, two Nginx variants chosen at build time:
#   docker build --build-arg NGINX_VARIANT=gateway .   (default: static files + /api/ and /ws/ proxy)
#   docker build --build-arg NGINX_VARIANT=static  .   (static files only, no proxy, no upstream)
FROM nginx:1.25-alpine

ARG NGINX_VARIANT=gateway

WORKDIR /usr/share/nginx/html

# Remove default nginx static assets
RUN rm -rf ./*

# Copy CloudPulse static dashboard
COPY index.html ./
COPY css/ ./css/
COPY js/ ./js/
COPY assets/ ./assets/

# Remove the image's stock server config and any stock templates, so only our template is used.
RUN rm -f /etc/nginx/conf.d/default.conf && rm -rf /etc/nginx/templates/*

COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/snippets/ /etc/nginx/snippets/

# Only the chosen template is copied. At container start the nginx image runs envsubst on
# /etc/nginx/templates/*.template and writes /etc/nginx/conf.d/<name>.conf.
# An unknown NGINX_VARIANT makes this COPY fail, which is the intended loud error.
COPY nginx/templates/${NGINX_VARIANT}.conf.template /etc/nginx/templates/${NGINX_VARIANT}.conf.template

# Defaults match the local Docker Compose network. Override them with -e / compose
# `environment:` (on AWS: the real backend host:port values and your VPC CIDR).
# They are config, not secrets. The static variant ignores the BACKEND_* values.
ENV BACKEND_A=backend-a:8001 \
    BACKEND_B=backend-b:8002 \
    VPC_CIDR=172.16.0.0/12

# Health check (Section 11)
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:80/ || exit 1

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
