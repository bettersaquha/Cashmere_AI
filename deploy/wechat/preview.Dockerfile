FROM node:22-alpine
WORKDIR /srv
COPY --chown=node:node preview.cjs public.json ./
RUN chmod 0444 preview.cjs public.json
USER node
RUN node -e "if (!require('./public.json').routes['/api/v1/demo']) process.exit(1)"
EXPOSE 8080
CMD ["node","preview.cjs"]
