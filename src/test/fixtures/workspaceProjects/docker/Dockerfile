ARG PLATFORM_VERSION=8.3.27.1786
ARG ONESCRIPT_VERSION=2.2.1
ARG VRUNNER_VERSION=3.0.2
ARG EDT_VERSION=2026.1

FROM onescript:${ONESCRIPT_VERSION} AS tools
ARG VRUNNER_VERSION
RUN opm install "vanessa-runner${VRUNNER_VERSION:+@$VRUNNER_VERSION}"

FROM edt:${EDT_VERSION} AS edt

FROM platform:${PLATFORM_VERSION}
COPY --from=edt /opt/1C/ /opt/1C/
COPY --from=edt /usr/local/bin/1cedtcli /usr/local/bin/1cedtcli
COPY --from=tools /usr/share/dotnet/ /usr/share/dotnet/
COPY --from=tools /var/oscript/ /var/oscript/
COPY --from=tools /usr/bin/vrunner /var/oscript/bin/vrunner
ENV OSCRIPTBIN=/var/oscript/bin PATH=/var/oscript/bin:/usr/share/dotnet:${PATH}
ENTRYPOINT ["vrunner"]
