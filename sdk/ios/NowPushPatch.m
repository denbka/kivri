#import "NowPushPatch.h"
#import <CommonCrypto/CommonDigest.h>
#include <bzlib.h>

static const NSUInteger maxBundle = 32 * 1024 * 1024;
static const NSUInteger maxPatch = 1024 * 1024;

static NSString *hexDigest(const unsigned char *out) {
  NSMutableString *s = [NSMutableString stringWithCapacity:64];
  for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
    [s appendFormat:@"%02x", out[i]];
  return s;
}

NSString *NowPushDigest(NSData *data) {
  unsigned char out[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, out);
  return hexDigest(out);
}

static NSData *source(NSURL *url) {
  if (!url.isFileURL)
    return nil;
  NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:url.path error:nil];
  if (![attrs.fileType isEqual:NSFileTypeRegular] || attrs.fileSize > maxBundle)
    return nil;
  NSData *bytes = [NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil];
  return bytes.length >= 128 && bytes.length <= maxBundle ? bytes : nil;
}

NSString *NowPushEmbeddedHash(NSURL *bundle) {
  NSData *bytes = source(bundle);
  return bytes ? NowPushDigest(bytes) : nil;
}

// ENDSLEY/BSDIFF43 uses little-endian sign-magnitude integers. Reject large
// values before arithmetic, even on a correctly signed, malformed release.
static int64_t number(const uint8_t *p) {
  int64_t value = p[7] & 127;
  for (int i = 6; i >= 0; i--)
    value = (value << 8) | p[i];
  return (p[7] & 128) ? -value : value;
}

typedef struct {
  bz_stream stream;
  BOOL ended;
  int64_t offset, add, extra, seek;
  unsigned int controls;
} Reader;

static BOOL take(Reader *r, uint8_t *out, unsigned int n) {
  r->stream.next_out = (char *)out;
  r->stream.avail_out = n;
  while (r->stream.avail_out) {
    if (r->ended)
      return NO;
    unsigned int available = r->stream.avail_out;
    int status = BZ2_bzDecompress(&r->stream);
    if (status != BZ_OK && status != BZ_STREAM_END)
      return NO;
    r->ended = status == BZ_STREAM_END;
    if (available == r->stream.avail_out)
      return NO;
  }
  return YES;
}

static BOOL finished(Reader *r) {
  // A read ending on the last byte may still need to consume the bzip2 CRC.
  if (!r->ended) {
    char last;
    r->stream.next_out = &last;
    r->stream.avail_out = 1;
    if (BZ2_bzDecompress(&r->stream) != BZ_STREAM_END || !r->stream.avail_out)
      return NO;
  }
  return !r->stream.avail_in && !r->add && !r->extra;
}

static BOOL fill(Reader *r, NSData *base, uint8_t *out, unsigned int n, int64_t remaining) {
  const uint8_t *bytes = base.bytes;
  while (n) {
    if (!r->add && !r->extra) {
      r->offset += r->seek;
      uint8_t triple[24];
      if (++r->controls > 65536 || !take(r, triple, sizeof(triple)))
        return NO;
      r->add = number(triple);
      r->extra = number(triple + 8);
      r->seek = number(triple + 16);
      if (r->offset < 0 || r->offset > (int64_t)base.length ||
          r->add < 0 || r->add > (int64_t)base.length - r->offset || r->add > remaining ||
          r->extra < 0 || r->extra > remaining - r->add ||
          r->seek < -(int64_t)maxBundle || r->seek > (int64_t)maxBundle)
        return NO;
      // Seek-only records are valid, so bound the total number of controls.
      if (!r->add && !r->extra)
        continue;
    }
    unsigned int count = (unsigned int)MIN((int64_t)n, r->add ? r->add : r->extra);
    if (!take(r, out, count))
      return NO;
    if (r->add) {
      for (unsigned int i = 0; i < count; i++)
        out[i] += bytes[r->offset + i];
      r->offset += count;
      r->add -= count;
    } else {
      r->extra -= count;
    }
    out += count;
    n -= count;
    remaining -= count;
  }
  return YES;
}

static NSURL *confirmed(NSString *root, NSDictionary *good) {
  NSNumber *sequence = [good isKindOfClass:NSDictionary.class] ? good[@"sequence"] : nil;
  if (![sequence isKindOfClass:NSNumber.class] || sequence.longLongValue <= 0 ||
      [good[@"assembled"] isEqual:@YES])
    return nil;
  NSString *path = [NSString stringWithFormat:@"versions/%lld/CodePush/main.jsbundle", sequence.longLongValue];
  return [NSURL fileURLWithPath:[root stringByAppendingPathComponent:path]];
}

// Write once. Do not materialize a second copy in the block cache in the startup window.
static NSString *commit(NSString *root, NSNumber *number, NSData *base, Reader *reader,
                        NSUInteger size, NSString *target) {
  NSString *dir = [root stringByAppendingPathComponent:
      [NSString stringWithFormat:@"versions/%lld/CodePush", number.longLongValue]];
  NSFileManager *fm = NSFileManager.defaultManager;
  if (![fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil])
    return nil;
  NSString *path = [dir stringByAppendingPathComponent:@"main.jsbundle"];
  NSString *temp = [dir stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
  FILE *out = fopen(temp.fileSystemRepresentation, "wbx");
  if (!out)
    return nil;

  CC_SHA256_CTX hash;
  CC_SHA256_Init(&hash);
  NSMutableData *buffer = [NSMutableData dataWithLength:65536];
  @try {
    for (NSUInteger offset = 0; offset < size;) {
      unsigned int n = (unsigned int)MIN((NSUInteger)65536, size - offset);
      const uint8_t *bytes = (const uint8_t *)base.bytes + (reader ? 0 : offset);
      if (reader) {
        if (!fill(reader, base, buffer.mutableBytes, n, size - offset))
          return nil;
        bytes = buffer.bytes;
      }
      CC_SHA256_Update(&hash, bytes, n);
      if (fwrite(bytes, 1, n, out) != n)
        return nil;
      offset += n;
    }
    int error = fclose(out);
    out = NULL;
    if (error || (reader && !finished(reader)))
      return nil;
    unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256_Final(bytes, &hash);
    NSString *actual = hexDigest(bytes);
    if (![actual isEqual:target] || rename(temp.fileSystemRepresentation, path.fileSystemRepresentation))
      return nil;
    return actual;
  } @finally {
    if (out)
      fclose(out);
    [fm removeItemAtPath:temp error:nil];
  }
}

NSString *NowPushApplyHermes(NSString *root, NSURL *embedded, NSDictionary *good, NSDictionary *plan) {
  if (![plan isKindOfClass:NSDictionary.class] || ![plan[@"size"] isKindOfClass:NSNumber.class])
    return nil;
  NSUInteger size = [plan[@"size"] unsignedIntegerValue];
  NSNumber *to = plan[@"sequence"];
  if (size < 128 || size > maxBundle || ![to isKindOfClass:NSNumber.class] ||
      to.longLongValue <= 0 || (confirmed(root, good) && to.longLongValue <= [good[@"sequence"] longLongValue]))
    return nil;

  NSURL *url = embedded;
  NSNumber *from = plan[@"from"];
  if (from) {
    url = confirmed(root, good);
    if (!url || ![from isEqual:good[@"sequence"]] || ![plan[@"base"] isEqual:good[@"bundleHash"]])
      return nil;
  }
  NSData *base = source(url);
  if (!base || ![NowPushDigest(base) isEqual:plan[@"base"]])
    return nil;
  if ([plan[@"base"] isEqual:plan[@"target"]])
    return base.length == size ? commit(root, to, base, NULL, size, plan[@"target"]) : nil;

  NSString *encoded = plan[@"data"];
  if (![encoded isKindOfClass:NSString.class] || encoded.length > 4 * ((maxPatch + 2) / 3))
    return nil;
  __attribute__((objc_precise_lifetime)) NSData *patch = [[NSData alloc] initWithBase64EncodedString:encoded options:0];
  const uint8_t *bytes = patch.bytes;
  if (patch.length < 28 || patch.length > maxPatch || patch.length >= size ||
      ![NowPushDigest(patch) isEqual:plan[@"hash"]] || memcmp(bytes, "ENDSLEY/BSDIFF43", 16) ||
      number(bytes + 16) != size)
    return nil;

  Reader reader = {0};
  reader.stream.next_in = (char *)bytes + 24;
  reader.stream.avail_in = (unsigned int)(patch.length - 24);
  if (BZ2_bzDecompressInit(&reader.stream, 0, 0) != BZ_OK)
    return nil;
  @try {
    return commit(root, to, base, &reader, size, plan[@"target"]);
  } @finally {
    BZ2_bzDecompressEnd(&reader.stream);
  }
}

// Match the server's content-defined boundaries only on a block fallback.
// Each recovered block is named by its own hash and rechecked during join.
NSArray *NowPushReuseBlocks(NSString *root, NSURL *embedded, NSDictionary *good, NSArray *items) {
  if (![items isKindOfClass:NSArray.class] || !items.count || items.count > 2048)
    return @[];
  NSData *base = source(confirmed(root, good) ?: embedded);
  if (!base)
    return @[];
  NSString *dir = [root stringByAppendingPathComponent:@"cache"];
  if (![NSFileManager.defaultManager createDirectoryAtPath:dir withIntermediateDirectories:YES
                                                attributes:nil error:nil])
    return @[];

  static uint32_t gear[256];
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    for (int i = 0; i < 256; i++) {
      char text[4];
      unsigned char digest[CC_SHA256_DIGEST_LENGTH];
      int len = snprintf(text, sizeof(text), "%d", i);
      CC_SHA256(text, len, digest);
      memcpy(&gear[i], digest, 4);
      gear[i] = CFSwapInt32BigToHost(gear[i]);
    }
  });

  NSMutableSet *wanted = [NSMutableSet setWithArray:items];
  NSMutableArray *hits = NSMutableArray.array;
  const uint8_t *bytes = base.bytes;
  NSUInteger start = 0;
  uint32_t state = 0;
  for (NSUInteger i = 0; i < base.length; i++) {
    state = (state << 1) + gear[bytes[i]];
    NSUInteger n = i + 1 - start;
    if (n < 131072 && (n < 16384 || (state & 32767)) && i + 1 != base.length)
      continue;
    @autoreleasepool {
      NSData *block = [NSData dataWithBytesNoCopy:(void *)(bytes + start) length:n freeWhenDone:NO];
      NSString *digest = NowPushDigest(block);
      if ([wanted containsObject:digest] &&
          [block writeToFile:[dir stringByAppendingPathComponent:digest] atomically:YES]) {
        [wanted removeObject:digest];
        [hits addObject:digest];
      }
    }
    if (!wanted.count)
      break;
    start = i + 1;
    state = 0;
  }
  return hits;
}
