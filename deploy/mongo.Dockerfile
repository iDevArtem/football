FROM mongo:8
COPY mongo-start.sh mongo-setup.js /opt/footbo/
ENTRYPOINT ["bash", "/opt/footbo/mongo-start.sh"]
