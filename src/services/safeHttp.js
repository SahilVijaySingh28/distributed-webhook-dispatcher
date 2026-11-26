import axios from "axios";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import ipaddr from "ipaddr.js";

function unsafeDestination() {
    const error = new Error("Unsafe destination blocked");
    error.code = "UNSAFE_DESTINATION";
    return error;
}

function isPublicAddress(address) {
    try {
        const ip = ipaddr.process(address);

        if (ip.range() !== "unicast") {
            return false;
        }

        if (ip.kind() === "ipv6") {
            return ip.match(ipaddr.parse("2000::"), 3)
                && !ip.match(ipaddr.parse("2001::"), 23)
                && !ip.match(ipaddr.parse("2002::"), 16)
                && !ip.match(ipaddr.parse("3fff::"), 20);
        }

        return true;

    } catch {
        return false;
    }
}

function safeLookup(hostname, options, callback) {

    dns.lookup(hostname, { all: true }, (error, addresses) => {

        if (error) {
            return callback(error);
        }

        if (
            addresses.length === 0 ||
            addresses.some(
                (entry) => !isPublicAddress(entry.address)
            )
        ) {
            return callback(unsafeDestination());
        }

        const family = options.family === "IPv4"
            ? 4
            : options.family === "IPv6"
                ? 6
                : options.family;

        const validAddresses = addresses.filter(
            (entry) => !family || entry.family === family
        );

        if (validAddresses.length === 0) {
            return callback(unsafeDestination());
        }

        if (options.all) {
            return callback(null, validAddresses);
        }

        return callback(
            null,
            validAddresses[0].address,
            validAddresses[0].family
        );
    });
}

const httpAgent = new http.Agent({
    lookup: safeLookup,
    keepAlive: false
});

const httpsAgent = new https.Agent({
    lookup: safeLookup,
    keepAlive: false
});

export async function postWebhook(
    destinationUrl,
    payload,
    timeout
) {
    const url = new URL(destinationUrl);

    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
    ) {
        throw unsafeDestination();
    }

    const hostname = url.hostname
        .replace(/^\[|\]$/g, "")
        .toLowerCase()
        .replace(/\.$/, "");

    if (
        hostname === "localhost" ||
        hostname.endsWith(".localhost")
    ) {
        throw unsafeDestination();
    }

    if (
        net.isIP(hostname) &&
        !isPublicAddress(hostname)
    ) {
        throw unsafeDestination();
    }

    const response = await axios.post(url.href, payload, {
        adapter: "http",

        headers: {
            "Content-Type": "application/json"
        },

        timeout,
        signal: AbortSignal.timeout(timeout),

        maxRedirects: 0,
        proxy: false,

        httpAgent,
        httpsAgent,

        validateStatus: () => true,

        responseType: "stream"
    });

    response.data.destroy();

    return response;
}