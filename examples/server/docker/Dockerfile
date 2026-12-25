FROM scratch
COPY --chmod=0555 shipping.elf /shipping
USER 65532:65532
EXPOSE 8787
HEALTHCHECK --interval=30s --start-period=10s --timeout=3s --retries=3 CMD ["/shipping", "--probe", "8787"]
ENTRYPOINT ["/shipping"]
CMD ["8787", "0", "0", "8", "--container"]
